// app/static/room.js

const urlParams = new URLSearchParams(window.location.search);
const classId = urlParams.get('id');
const classTitle = urlParams.get('title') || 'کلاس آنلاین';
const userRole = urlParams.get('role') || 'student';

const savedUser = localStorage.getItem("classita_user");
if (!savedUser || !classId) {
    alert("اطلاعات ورود یا کلاس نامعتبر است.");
    window.location.href = "/";
}

const currentUser = JSON.parse(savedUser);

// مقداردهی اولیه به هدر
document.getElementById("class-title-header").textContent = classTitle;
document.getElementById("class-role-badge").textContent = userRole === 'teacher' ? 'نقش شما: استاد کلاس' : 'نقش شما: شاگرد';

// ==================== مدیریت وب‌سوکت ====================
const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
const wsUrl = `${protocol}//${window.location.host}/ws/class/${classId}?user_id=${currentUser.id}&name=${encodeURIComponent(currentUser.display_name)}&role=${userRole}`;

let socket = null;

function connectWebSocket() {
    socket = new WebSocket(wsUrl);

    socket.onopen = () => {
        addSystemMessage("ارتباط زنده با کلاس برقرار شد.");
    };

    socket.onmessage = (event) => {
        const data = JSON.parse(event.data);

        if (data.type === "chat") {
            addChatMessage(data);
        } else if (data.type === "system") {
            addSystemMessage(data.message);
            if (data.online_users) {
                updateOnlineUsers(data.online_users);
            }
        } else if (data.type === "alert") {
            addAlertMessage(data.message);
        }
    };

    socket.onclose = () => {
        addSystemMessage("ارتباط با کلاس قطع شد. در حال اتصال مجدد...");
        setTimeout(connectWebSocket, 3000);
    };
}

function addChatMessage(data) {
    const container = document.getElementById("messages-container");
    const isMe = data.sender_id === currentUser.id;

    const div = document.createElement("div");
    div.className = `flex flex-col ${isMe ? 'items-end' : 'items-start'}`;

    div.innerHTML = `
        <div class="flex items-center gap-1.5 mb-1 text-[11px] text-slate-400">
            <span class="font-bold ${data.role === 'teacher' ? 'text-blue-600' : 'text-slate-600'}">${data.sender_name}</span>
            <span>${data.time}</span>
        </div>
        <div class="max-w-xs sm:max-w-md px-3.5 py-2 rounded-2xl text-xs leading-relaxed ${
            isMe ? 'bg-blue-600 text-white rounded-br-none' : 'bg-white border border-slate-200 text-slate-800 rounded-bl-none shadow-xs'
        }">
            ${data.message}
        </div>
    `;

    container.appendChild(div);
    container.scrollTop = container.scrollHeight;
}

function addSystemMessage(text) {
    const container = document.getElementById("messages-container");
    const div = document.createElement("div");
    div.className = "text-center my-1";
    div.innerHTML = `<span class="px-2.5 py-1 bg-slate-200/70 text-slate-600 text-[10px] rounded-full">${text}</span>`;
    container.appendChild(div);
    container.scrollTop = container.scrollHeight;
}

function addAlertMessage(text) {
    const container = document.getElementById("messages-container");
    const div = document.createElement("div");
    div.className = "text-center my-1";
    div.innerHTML = `<span class="px-3 py-1 bg-amber-100 border border-amber-200 text-amber-800 font-bold text-xs rounded-xl shadow-xs">${text}</span>`;
    container.appendChild(div);
    container.scrollTop = container.scrollHeight;
}

function updateOnlineUsers(users) {
    const list = document.getElementById("online-users-list");
    const countEl = document.getElementById("online-count");
    countEl.textContent = `${users.length} آنلاین`;
    list.innerHTML = "";

    users.forEach(u => {
        const li = document.createElement("li");
        li.className = "flex items-center justify-between p-1.5 rounded-lg bg-slate-50 border border-slate-100";
        li.innerHTML = `
            <span class="font-medium text-slate-700 truncate">${u.name}</span>
            <span class="text-[9px] px-1.5 py-0.5 rounded ${u.role === 'teacher' ? 'bg-blue-100 text-blue-700' : 'bg-slate-200 text-slate-600'}">
                ${u.role === 'teacher' ? 'استاد' : 'شاگرد'}
            </span>
        `;
        list.appendChild(li);
    });
}

// رویداد ارسال پیام
document.getElementById("chat-form").onsubmit = (e) => {
    e.preventDefault();
    const input = document.getElementById("chat-input");
    const msg = input.value.trim();
    if (!msg || !socket || socket.readyState !== WebSocket.OPEN) return;

    socket.send(JSON.stringify({ type: "chat", message: msg }));
    input.value = "";
};

// دست بلند کردن
document.getElementById("btn-raise-hand").onclick = () => {
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify({ type: "raise_hand" }));
};

// ==================== هارت‌بیت دقیق حضور (۵ ثانیه‌ای) ====================
let isWindowFocused = !document.hidden;

window.addEventListener("focus", () => { isWindowFocused = true; });
window.addEventListener("blur", () => { isWindowFocused = false; });
document.addEventListener("visibilitychange", () => {
    isWindowFocused = !document.hidden;
});

function sendAttendancePulse() {
    if (currentUser && classId) {
        fetch(`/api/attendance/heartbeat?classroom_id=${classId}&user_id=${currentUser.id}&is_focused=${isWindowFocused}`, {
            method: "POST"
        }).catch(() => {});
    }
}

// ارسال اولین پالس بلافاصله
sendAttendancePulse();

// پالس مداوم هر ۵ ثانیه
setInterval(sendAttendancePulse, 5000);

// هنگام بستن یا لود مجدد صفحه
window.addEventListener("beforeunload", () => {
    if (currentUser && classId) {
        navigator.sendBeacon(`/api/attendance/leave?classroom_id=${classId}&user_id=${currentUser.id}`);
    }
});

// ==================== پنل زنده گزارش استاد ====================
let attendancePollingTimer = null;

function initTeacherAttendance() {
    const reportBtn = document.getElementById("btn-attendance-report");
    const modal = document.getElementById("attendance-modal");
    const btnClose = document.getElementById("btn-close-attendance-modal");
    const btnDone = document.getElementById("btn-modal-done");

    if (userRole !== "teacher" || !reportBtn) return;

    // نمایش دکمه برای استاد
    reportBtn.classList.remove("hidden");
    reportBtn.classList.add("inline-flex");

    const closeModal = () => {
        modal.classList.add("hidden");
        if (attendancePollingTimer) {
            clearInterval(attendancePollingTimer);
            attendancePollingTimer = null;
        }
    };

    const openModal = () => {
        modal.classList.remove("hidden");
        loadAttendanceReport();

        // پایش زنده و رفرش هر ۴ ثانیه برای دیدن ثانیه‌شمار
        if (!attendancePollingTimer) {
            attendancePollingTimer = setInterval(loadAttendanceReport, 4000);
        }
    };

    reportBtn.onclick = openModal;
    btnClose.onclick = closeModal;
    btnDone.onclick = closeModal;
}

async function loadAttendanceReport() {
    const tbody = document.getElementById("attendance-table-body");
    try {
        const res = await fetch(`/api/attendance/report/${classId}`);
        if (!res.ok) return;
        const list = await res.json();

        if (!list || list.length === 0) {
            tbody.innerHTML = `<tr><td colspan="5" class="text-center py-6 text-slate-400">هنوز رکوردی ثبت نشده است.</td></tr>`;
            return;
        }

        tbody.innerHTML = "";
        list.forEach(item => {
            const tr = document.createElement("tr");
            tr.className = "hover:bg-slate-50 transition border-b border-slate-100";

            const statusHtml = item.is_online
                ? `<span class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                     <span class="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-ping"></span> آنلاین
                   </span>`
                : `<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-500">
                     ${item.status_text}
                   </span>`;

            let barColor = "bg-emerald-500";
            if (item.efficiency_percentage < 50) barColor = "bg-rose-500";
            else if (item.efficiency_percentage < 75) barColor = "bg-amber-500";

            tr.innerHTML = `
                <td class="py-3 pr-2">
                    <span class="font-bold text-slate-800">${item.name}</span>
                    <span class="block text-[10px] text-slate-400 font-mono">ورود: ${item.joined_at}</span>
                </td>
                <td class="py-3 text-center">${statusHtml}</td>
                <td class="py-3">
                    <span class="font-bold text-emerald-600 bg-emerald-50 px-2.5 py-1 rounded-lg inline-block border border-emerald-100">
                        ⚡ ${item.active_formatted}
                    </span>
                </td>
                <td class="py-3">
                    <span class="font-bold text-rose-600 bg-rose-50 px-2.5 py-1 rounded-lg inline-block border border-rose-100">
                        💤 ${item.idle_formatted}
                    </span>
                </td>
                <td class="py-3 text-center">
                    <div class="flex items-center justify-center gap-2">
                        <div class="w-16 bg-slate-200 rounded-full h-2 overflow-hidden">
                            <div class="${barColor} h-2 rounded-full transition-all duration-500" style="width: ${item.efficiency_percentage}%"></div>
                        </div>
                        <span class="font-mono font-bold text-[11px] text-slate-700">${item.efficiency_percentage}%</span>
                    </div>
                </td>
            `;
            tbody.appendChild(tr);
        });
    } catch (e) {
        console.error("خطا در بارگذاری گزارش:", e);
    }
}

// راه‌اندازی پس از بارگذاری صفحه
document.addEventListener("DOMContentLoaded", () => {
    initTeacherAttendance();
});

// اتصال به وب‌سوکت
connectWebSocket();
