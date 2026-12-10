// app/static/classrooms.js

let currentUser = null;
let currentTab = "teach"; // "teach" or "learn"

document.addEventListener("DOMContentLoaded", () => {
    initApp();
});

function initApp() {
    const savedUser = localStorage.getItem("classita_user");
    if (savedUser) {
        try {
            currentUser = JSON.parse(savedUser);
            renderDashboard();
            return;
        } catch (e) {
            localStorage.removeItem("classita_user");
        }
    }
    renderLogin();
}

function renderLogin() {
    const loginSection = document.getElementById("login-section");
    const appSection = document.getElementById("app-section");
    loginSection.classList.remove("hidden");
    appSection.classList.add("hidden");

    const btnLogin = document.getElementById("btn-login");
    const nameInput = document.getElementById("display-name-input");

    btnLogin.onclick = async () => {
        const name = nameInput.value.trim();
        if (!name) {
            alert("لطفاً یک نام وارد کنید.");
            return;
        }

        try {
            const res = await fetch("/api/auth/guest", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ name })
            });

            if (!res.ok) throw new Error("خطا در ورود به سیستم");
            currentUser = await res.json();
            localStorage.setItem("classita_user", JSON.stringify(currentUser));
            renderDashboard();
        } catch (err) {
            alert(err.message);
        }
    };
}

function renderDashboard() {
    const loginSection = document.getElementById("login-section");
    const appSection = document.getElementById("app-section");
    const loggedUserName = document.getElementById("logged-user-name");
    const btnLogout = document.getElementById("btn-logout");

    loginSection.classList.add("hidden");
    appSection.classList.remove("hidden");
    loggedUserName.textContent = currentUser.display_name;

    btnLogout.onclick = () => {
        localStorage.removeItem("classita_user");
        currentUser = null;
        renderLogin();
    };

    setupTabs();
    setupForms();
    setupModal();
    loadCurrentTabClassrooms();
}

function setupTabs() {
    const tabTeachBtn = document.getElementById("tab-teach-btn");
    const tabLearnBtn = document.getElementById("tab-learn-btn");
    const teachBox = document.getElementById("teach-box");
    const learnBox = document.getElementById("learn-box");
    const listTitle = document.getElementById("list-title");

    tabTeachBtn.onclick = () => {
        currentTab = "teach";
        tabTeachBtn.className = "py-2 text-xs font-bold rounded-xl transition bg-white text-blue-700 shadow-sm";
        tabLearnBtn.className = "py-2 text-xs font-bold rounded-xl transition text-slate-600";
        teachBox.classList.remove("hidden");
        learnBox.classList.add("hidden");
        listTitle.textContent = "کلاس‌های تدریس شما (استاد):";
        loadCurrentTabClassrooms();
    };

    tabLearnBtn.onclick = () => {
        currentTab = "learn";
        tabLearnBtn.className = "py-2 text-xs font-bold rounded-xl transition bg-white text-emerald-700 shadow-sm";
        tabTeachBtn.className = "py-2 text-xs font-bold rounded-xl transition text-slate-600";
        teachBox.classList.add("hidden");
        learnBox.classList.remove("hidden");
        listTitle.textContent = "کلاس‌هایی که در آن‌ها شاگرد هستید:";
        loadCurrentTabClassrooms();
    };
}

function showStatus(message, isError = false) {
    const el = document.getElementById("status-message");
    el.classList.remove("hidden");
    el.textContent = message;
    if (isError) {
        el.className = "text-xs p-3 rounded-xl bg-rose-50 text-rose-700 border border-rose-200";
    } else {
        el.className = "text-xs p-3 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200";
    }
    setTimeout(() => {
        el.classList.add("hidden");
    }, 4500);
}

// تابع کمکی برای کپی به کلیپ‌بورد با فیدبک بصری
async function copyToClipboard(text, triggerBtn) {
    try {
        await navigator.clipboard.writeText(text);
        if (triggerBtn) {
            const originalHTML = triggerBtn.innerHTML;
            triggerBtn.innerHTML = `کپی شد ✓`;
            triggerBtn.classList.add("bg-emerald-100", "text-emerald-700", "border-emerald-300");
            setTimeout(() => {
                triggerBtn.innerHTML = originalHTML;
                triggerBtn.classList.remove("bg-emerald-100", "text-emerald-700", "border-emerald-300");
            }, 2000);
        }
    } catch {
        // روش پشتیبان برای مرورگرهای قدیمی‌تر
        const textarea = document.createElement("textarea");
        textarea.value = text;
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand("copy");
        document.body.removeChild(textarea);
        if (triggerBtn) {
            triggerBtn.innerText = "کپی شد ✓";
            setTimeout(() => { triggerBtn.innerText = `کد: ${text}`; }, 2000);
        }
    }
}

function setupForms() {
    // ایجاد کلاس جدید
    const btnCreate = document.getElementById("btn-create-class");
    btnCreate.onclick = async () => {
        const title = document.getElementById("create-title").value.trim();
        const desc = document.getElementById("create-desc").value.trim();

        if (!title) {
            showStatus("عنوان کلاس الزامی است", true);
            return;
        }

        try {
            const res = await fetch("/api/classrooms/", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    title,
                    description: desc || null,
                    teacher_id: currentUser.id
                })
            });

            const data = await res.json();
            if (!res.ok) throw new Error(data.detail || "خطا در ساخت کلاس");

            showStatus(`کلاس «${data.title}» ساخته شد. کد دعوت: ${data.join_code}`);
            copyToClipboard(data.join_code);
            document.getElementById("create-title").value = "";
            document.getElementById("create-desc").value = "";
            loadCurrentTabClassrooms();
        } catch (err) {
            showStatus(err.message, true);
        }
    };

    // عضویت با کد دعوت
    const btnJoin = document.getElementById("btn-join-class");
    btnJoin.onclick = async () => {
        const code = document.getElementById("join-code-input").value.trim().toUpperCase();

        if (!code || code.length < 4) {
            showStatus("لطفاً کد دعوت معتبر وارد کنید", true);
            return;
        }

        try {
            const res = await fetch("/api/classrooms/join", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    join_code: code,
                    user_id: currentUser.id
                })
            });

            const data = await res.json();
            if (!res.ok) throw new Error(data.detail || "کد نامعتبر است یا قبلاً عضو شده‌اید");

            showStatus(`با موفقیت به کلاس «${data.classroom.title}» پیوستید!`);
            document.getElementById("join-code-input").value = "";
            loadCurrentTabClassrooms();
        } catch (err) {
            showStatus(err.message, true);
        }
    };
}

function setupModal() {
    const modal = document.getElementById("students-modal");
    const btnClose = document.getElementById("btn-close-modal");
    btnClose.onclick = () => modal.classList.add("hidden");
}

async function openStudentsModal(classId, classTitle) {
    const modal = document.getElementById("students-modal");
    const titleEl = document.getElementById("modal-class-title");
    const listEl = document.getElementById("modal-students-list");

    titleEl.textContent = `شاگردان کلاس «${classTitle}»`;
    listEl.innerHTML = '<li class="text-slate-400 text-center py-2">در حال بارگذاری...</li>';
    modal.classList.remove("hidden");

    try {
        const res = await fetch(`/api/classrooms/${classId}/students`);
        const students = await res.json();
        listEl.innerHTML = "";

        if (!students || students.length === 0) {
            listEl.innerHTML = '<li class="text-slate-400 text-center py-2">هنوز کسی عضو نشده است.</li>';
            return;
        }

        students.forEach(s => {
            const li = document.createElement("li");
            li.className = "flex items-center justify-between p-2 bg-slate-50 rounded-lg border border-slate-100";
            li.innerHTML = `
                <span class="font-medium text-slate-700">${s.display_name}</span>
                <span class="text-[10px] text-slate-400">${new Date(s.joined_at).toLocaleDateString('fa-IR')}</span>
            `;
            listEl.appendChild(li);
        });
    } catch {
        listEl.innerHTML = '<li class="text-rose-500 text-center py-2">خطا در دریافت لیست</li>';
    }
}

async function deleteClassroom(classId) {
    if (!confirm("آیا از حذف این کلاس و تمام اطلاعات آن مطمئن هستید؟ این عمل غیرقابل بازگشت است.")) return;

    try {
        const res = await fetch(`/api/classrooms/${classId}?teacher_id=${currentUser.id}`, {
            method: "DELETE"
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || "خطا در حذف کلاس");

        showStatus(data.message || "کلاس و تمام اطلاعات مرتبط با موفقیت حذف شدند.");
        loadCurrentTabClassrooms();
    } catch (err) {
        showStatus(err.message, true);
    }
}

async function leaveClassroom(classId) {
    if (!confirm("آیا می‌خواهید از این کلاس خارج شوید؟")) return;

    try {
        const res = await fetch(`/api/classrooms/leave/${classId}?user_id=${currentUser.id}`, {
            method: "DELETE"
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || "خطا در لغو عضویت");

        showStatus(data.message || "شما از کلاس خارج شدید.");
        loadCurrentTabClassrooms();
    } catch (err) {
        showStatus(err.message, true);
    }
}

async function loadCurrentTabClassrooms() {
    const listEl = document.getElementById("classrooms-list");
    listEl.innerHTML = '<li class="text-xs text-slate-400 py-2">در حال بارگذاری...</li>';

    const endpoint = currentTab === "teach"
        ? `/api/classrooms/teacher/${currentUser.id}`
        : `/api/classrooms/student/${currentUser.id}`;

    try {
        const res = await fetch(endpoint);
        if (!res.ok) throw new Error();
        const data = await res.json();

        listEl.innerHTML = "";
        const items = currentTab === "teach" ? data : data.map(d => d.classroom);

        if (!items || items.length === 0) {
            listEl.innerHTML = `<li class="text-xs text-slate-400 py-3 text-center bg-slate-50 rounded-xl border border-dashed border-slate-200">
                ${currentTab === "teach" ? "شما هنوز کلاسی نساخته‌اید." : "در کلاسی عضو نیستید."}
            </li>`;
            return;
        }

        items.forEach(c => {
            const li = document.createElement("li");
            li.className = "p-3 bg-white border border-slate-200 rounded-2xl shadow-sm flex flex-col gap-2";

            if (currentTab === "teach") {
                // کارت مخصوص استاد
                li.innerHTML = `
                    <div class="flex items-center justify-between">
                        <span class="font-bold text-slate-800 text-xs">${c.title}</span>
                        <button class="btn-copy-code inline-flex items-center gap-1 text-[10px] bg-blue-50 hover:bg-blue-100 text-blue-700 px-2 py-0.5 rounded-full font-mono font-bold border border-blue-200 transition active:scale-95 cursor-pointer" title="برای کپی کلیک کنید">
                            <span>کد: ${c.join_code}</span>
                            <svg class="w-3 h-3 text-blue-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"/>
                            </svg>
                        </button>
                    </div>
                    ${c.description ? `<p class="text-[11px] text-slate-500">${c.description}</p>` : ""}
                    <div class="flex items-center justify-between pt-2 border-t border-slate-100 mt-1">
                        <button class="btn-students text-[11px] text-blue-600 hover:text-blue-800 font-medium">مشاهده شاگردان</button>
                        <div class="flex items-center gap-2">
                            <button class="btn-enter-class px-2.5 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-[10px] font-bold transition">ورود به کلاس</button>
                            <button class="btn-delete text-[11px] text-rose-500 hover:text-rose-700">حذف</button>
                        </div>
                    </div>
                `;

                const copyBtn = li.querySelector(".btn-copy-code");
                copyBtn.onclick = () => copyToClipboard(c.join_code, copyBtn);

                li.querySelector(".btn-students").onclick = () => openStudentsModal(c.id, c.title);
                li.querySelector(".btn-delete").onclick = () => deleteClassroom(c.id);
                li.querySelector(".btn-enter-class").onclick = () => {
                    window.location.href = `/room?id=${c.id}&title=${encodeURIComponent(c.title)}&role=teacher`;
                };

            } else {
                // کارت مخصوص دانش‌آموز
                li.innerHTML = `
                    <div class="flex items-center justify-between">
                        <span class="font-bold text-slate-800 text-xs">${c.title}</span>
                        <span class="text-[10px] bg-emerald-50 text-emerald-700 px-2 py-0.5 rounded-full font-mono font-bold border border-emerald-100">شاگرد</span>
                    </div>
                    ${c.description ? `<p class="text-[11px] text-slate-500">${c.description}</p>` : ""}
                    <div class="flex items-center justify-between pt-2 border-t border-slate-100 mt-1">
                        <button class="btn-enter-class px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[10px] font-bold transition">ورود به کلاس</button>
                        <button class="btn-leave text-[11px] text-rose-500 hover:text-rose-700">ترک کلاس</button>
                    </div>
                `;

                li.querySelector(".btn-leave").onclick = () => leaveClassroom(c.id);
                li.querySelector(".btn-enter-class").onclick = () => {
                    window.location.href = `/room?id=${c.id}&title=${encodeURIComponent(c.title)}&role=student`;
                };
            }

            listEl.appendChild(li);
        });
    } catch {
        listEl.innerHTML = '<li class="text-xs text-rose-500 py-2">خطا در بارگذاری فهرست کلاس‌ها</li>';
    }
}
