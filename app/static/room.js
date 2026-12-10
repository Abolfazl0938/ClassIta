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
const userDisplayName = currentUser.display_name || currentUser.full_name || currentUser.first_name || currentUser.username || `کاربر ${currentUser.id}`;

// مقداردهی اولیه به هدر
document.getElementById("class-title-header").textContent = classTitle;
document.getElementById("class-role-badge").textContent = userRole === 'teacher' ? 'نقش شما: استاد کلاس' : 'نقش شما: شاگرد';

// ==================== متغیرهای WebRTC و رسانه ====================
let localStream = null;
let isAudioActive = false;
let isVideoActive = false;
let canBroadcast = (userRole === 'teacher');

const peerConnections = {};
const pendingIceCandidates = {};

const rtcConfiguration = {
    iceServers: [
        { urls: "stun:stun.l.google.com:19302" },
        { urls: "stun:stun1.l.google.com:19302" }
    ]
};

const btnMic = document.getElementById("btn-toggle-mic");
const btnCam = document.getElementById("btn-toggle-cam");
const micText = document.getElementById("mic-text");
const camText = document.getElementById("cam-text");

function updateMediaControlsVisibility() {
    if (canBroadcast) {
        btnMic.classList.remove("hidden");
        btnMic.classList.add("inline-flex");
        btnCam.classList.remove("hidden");
        btnCam.classList.add("inline-flex");
    } else {
        btnMic.classList.add("hidden");
        btnMic.classList.remove("inline-flex");
        btnCam.classList.add("hidden");
        btnCam.classList.remove("inline-flex");
        stopLocalStreamCompletely();
    }
}

// ==================== مدیریت وب‌سوکت ====================
const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
const wsUrl = `${protocol}//${window.location.host}/ws/class/${classId}?user_id=${currentUser.id}&name=${encodeURIComponent(userDisplayName)}&role=${userRole}`;

let socket = null;

function connectWebSocket() {
    socket = new WebSocket(wsUrl);

    socket.onopen = () => {
        addSystemMessage("ارتباط زنده با کلاس برقرار شد.");
        // به محض برقراری اتصال وب‌سوکت، حضور اولیه ثبت می‌شود
        sendHeartbeat();
    };

    socket.onmessage = async (event) => {
        const data = JSON.parse(event.data);

        if (data.type === "init_state") {
            canBroadcast = (userRole === "teacher") || data.can_broadcast;
            updateMediaControlsVisibility();
            if (data.online_users) {
                updateOnlineUsers(data.online_users);
            }
        } else if (data.type === "chat") {
            addChatMessage(data);
        } else if (data.type === "system") {
            addSystemMessage(data.message);
            if (data.online_users) {
                updateOnlineUsers(data.online_users);
            }
        } else if (data.type === "alert") {
            addAlertMessage(data.message);
        } else if (data.type === "permission_granted") {
            canBroadcast = true;
            updateMediaControlsVisibility();
            addAlertMessage("🎙️ استاد اجازه صحبت و پخش تصویر را به شما داد.");
            await autoStartBroadcast();
        } else if (data.type === "permission_revoked") {
            canBroadcast = false;
            updateMediaControlsVisibility();
            stopLocalStreamCompletely();
            addAlertMessage("🔒 اجازه صحبت شما توسط استاد لغو شد.");
        } else if (data.type === "webrtc_offer") {
            await handleWebRtcOffer(data);
        } else if (data.type === "webrtc_answer") {
            await handleWebRtcAnswer(data);
        } else if (data.type === "webrtc_ice") {
            await handleWebRtcCandidate(data);
        } else if (data.type === "stream_stopped") {
            handleStreamStopped(data.user_id);
        }
    };

    socket.onclose = () => {
        addSystemMessage("ارتباط با کلاس قطع شد. در حال تلاش برای اتصال مجدد...");
        setTimeout(connectWebSocket, 3000);
    };
}

// ==================== کنترل رسانه و WebRTC ====================

async function enableAudioHardware() {
    try {
        const audioStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const newAudioTrack = audioStream.getAudioTracks()[0];
        
        if (!localStream) {
            localStream = new MediaStream([newAudioTrack]);
        } else {
            localStream.getAudioTracks().forEach(t => { t.stop(); localStream.removeTrack(t); });
            localStream.addTrack(newAudioTrack);
        }
        isAudioActive = true;
        attachStreamToVideo(localStream, currentUser.id, userRole, userDisplayName, true);
        await renegotiateAllPeers();
    } catch (err) {
        console.error("خطای دسترسی به میکروفون:", err);
        addAlertMessage("امکان دسترسی به میکروفون وجود ندارد.");
        isAudioActive = false;
    }
}

function disableAudioHardware() {
    if (localStream) {
        localStream.getAudioTracks().forEach(t => {
            t.stop();
            localStream.removeTrack(t);
        });
    }
    isAudioActive = false;
    renegotiateAllPeers();
}

async function enableVideoHardware() {
    try {
        const videoStream = await navigator.mediaDevices.getUserMedia({
            video: { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { max: 24 } }
        });
        const newVideoTrack = videoStream.getVideoTracks()[0];

        if (!localStream) {
            localStream = new MediaStream([newVideoTrack]);
        } else {
            localStream.getVideoTracks().forEach(t => { t.stop(); localStream.removeTrack(t); });
            localStream.addTrack(newVideoTrack);
        }
        isVideoActive = true;
        attachStreamToVideo(localStream, currentUser.id, userRole, userDisplayName, true);
        await renegotiateAllPeers();
    } catch (err) {
        console.error("خطای دسترسی به دوربین:", err);
        addAlertMessage("امکان دسترسی به دوربین وجود ندارد.");
        isVideoActive = false;
    }
}

function disableVideoHardware() {
    if (localStream) {
        localStream.getVideoTracks().forEach(t => {
            t.stop();
            localStream.removeTrack(t);
        });
    }
    isVideoActive = false;

    if (userRole === 'teacher') {
        const video = document.getElementById("teacher-video");
        const placeholder = document.getElementById("teacher-placeholder");
        if (video) video.srcObject = localStream && localStream.getTracks().length > 0 ? localStream : null;
        if (placeholder && !isVideoActive) placeholder.classList.remove("hidden");
    } else {
        const box = document.getElementById("student-stream-box");
        const video = document.getElementById("student-video");
        const placeholder = document.getElementById("student-placeholder");
        if (video) video.srcObject = localStream && localStream.getTracks().length > 0 ? localStream : null;
        if (!isVideoActive && !isAudioActive) {
            if (box) box.classList.add("hidden");
            if (placeholder) placeholder.classList.remove("hidden");
        }
    }

    renegotiateAllPeers();

    if (socket && socket.readyState === WebSocket.OPEN && !isAudioActive && !isVideoActive) {
        socket.send(JSON.stringify({ type: "stop_broadcast_self" }));
    }
}

async function autoStartBroadcast() {
    await enableAudioHardware();
    updateButtonStates();
}

function stopLocalStreamCompletely() {
    if (localStream) {
        localStream.getTracks().forEach(t => t.stop());
        localStream = null;
    }
    isAudioActive = false;
    isVideoActive = false;
    updateButtonStates();
    handleStreamStopped(currentUser.id);
}

function getOrCreatePeerConnection(targetUserId, targetRole, targetName) {
    if (peerConnections[targetUserId]) {
        return peerConnections[targetUserId];
    }

    const pc = new RTCPeerConnection(rtcConfiguration);
    peerConnections[targetUserId] = pc;
    pendingIceCandidates[targetUserId] = [];

    if (localStream && canBroadcast) {
        localStream.getTracks().forEach(track => {
            pc.addTrack(track, localStream);
        });
    }

    pc.onicecandidate = (event) => {
        if (event.candidate && socket && socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({
                type: "webrtc_ice",
                target_id: targetUserId,
                data: event.candidate
            }));
        }
    };

    pc.ontrack = (event) => {
        if (event.streams && event.streams[0]) {
            attachStreamToVideo(event.streams[0], targetUserId, targetRole, targetName, false);
        }
    };

    pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed' || pc.connectionState === 'closed') {
            handleStreamStopped(targetUserId);
        }
    };

    return pc;
}

async function startBroadcastToPeer(targetUserId, targetRole, targetName) {
    if (!canBroadcast) return;
    const pc = getOrCreatePeerConnection(targetUserId, targetRole, targetName);

    if (localStream) {
        const senders = pc.getSenders();
        localStream.getTracks().forEach(track => {
            const alreadyAdded = senders.some(s => s.track && s.track.id === track.id);
            if (!alreadyAdded) {
                pc.addTrack(track, localStream);
            }
        });
    }

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);

    socket.send(JSON.stringify({
        type: "webrtc_offer",
        target_id: targetUserId,
        data: offer
    }));
}

async function renegotiateAllPeers() {
    for (const targetId in peerConnections) {
        const pc = peerConnections[targetId];
        const senders = pc.getSenders();

        if (localStream && canBroadcast) {
            localStream.getTracks().forEach(track => {
                const sender = senders.find(s => s.track && s.track.kind === track.kind);
                if (sender) {
                    sender.replaceTrack(track);
                } else {
                    pc.addTrack(track, localStream);
                }
            });

            senders.forEach(sender => {
                if (sender.track && !localStream.getTracks().some(t => t.id === sender.track.id)) {
                    pc.removeTrack(sender);
                }
            });
        } else {
            senders.forEach(sender => pc.removeTrack(sender));
        }

        try {
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            socket.send(JSON.stringify({
                type: "webrtc_offer",
                target_id: parseInt(targetId),
                data: offer
            }));
        } catch (e) {
            console.error("خطا در مذاکره وب‌آرتی‌سی:", e);
        }
    }
}

async function handleWebRtcOffer(msg) {
    const senderId = msg.sender_id;
    const pc = getOrCreatePeerConnection(senderId, msg.role, msg.sender_name);

    if (localStream && canBroadcast) {
        const senders = pc.getSenders();
        localStream.getTracks().forEach(track => {
            const alreadyAdded = senders.some(s => s.track && s.track.id === track.id);
            if (!alreadyAdded) {
                pc.addTrack(track, localStream);
            }
        });
    }

    await pc.setRemoteDescription(new RTCSessionDescription(msg.data));

    if (pendingIceCandidates[senderId] && pendingIceCandidates[senderId].length > 0) {
        for (const candidate of pendingIceCandidates[senderId]) {
            await pc.addIceCandidate(candidate);
        }
        pendingIceCandidates[senderId] = [];
    }

    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);

    socket.send(JSON.stringify({
        type: "webrtc_answer",
        target_id: senderId,
        data: answer
    }));
}

async function handleWebRtcAnswer(msg) {
    const pc = peerConnections[msg.sender_id];
    if (pc) {
        await pc.setRemoteDescription(new RTCSessionDescription(msg.data));
        if (pendingIceCandidates[msg.sender_id] && pendingIceCandidates[msg.sender_id].length > 0) {
            for (const candidate of pendingIceCandidates[msg.sender_id]) {
                await pc.addIceCandidate(candidate);
            }
            pendingIceCandidates[msg.sender_id] = [];
        }
    }
}

async function handleWebRtcCandidate(msg) {
    const pc = peerConnections[msg.sender_id];
    if (pc && pc.remoteDescription && pc.remoteDescription.type) {
        try {
            await pc.addIceCandidate(new RTCIceCandidate(msg.data));
        } catch (e) {
            console.error("خطا در افزودن کاندیدای ICE:", e);
        }
    } else {
        if (!pendingIceCandidates[msg.sender_id]) {
            pendingIceCandidates[msg.sender_id] = [];
        }
        pendingIceCandidates[msg.sender_id].push(new RTCIceCandidate(msg.data));
    }
}

function attachStreamToVideo(stream, uid, role, name, isLocal = false) {
    if (role === 'teacher') {
        const video = document.getElementById("teacher-video");
        const placeholder = document.getElementById("teacher-placeholder");
        const label = document.getElementById("teacher-video-label");

        if (video) {
            video.srcObject = stream;
            video.muted = isLocal;
            video.play().catch(() => {});
        }
        if (placeholder) placeholder.classList.add("hidden");
        if (label) label.textContent = name || "استاد کلاس";
    } else {
        const box = document.getElementById("student-stream-box");
        const video = document.getElementById("student-video");
        const placeholder = document.getElementById("student-placeholder");
        const label = document.getElementById("student-video-label");

        if (box) box.classList.remove("hidden");
        if (video) {
            video.srcObject = stream;
            video.muted = isLocal;
            video.play().catch(() => {});
        }
        if (placeholder) placeholder.classList.add("hidden");
        if (label) label.textContent = name || "پاسخ‌دهنده";
    }
}

function handleStreamStopped(uid) {
    if (peerConnections[uid]) {
        peerConnections[uid].close();
        delete peerConnections[uid];
    }
    delete pendingIceCandidates[uid];

    const studentBox = document.getElementById("student-stream-box");
    const studentVid = document.getElementById("student-video");
    const studentPh = document.getElementById("student-placeholder");

    if (uid !== currentUser.id || !canBroadcast) {
        if (studentVid) {
            studentVid.pause();
            studentVid.srcObject = null;
        }
        if (studentPh) studentPh.classList.remove("hidden");
        if (studentBox) studentBox.classList.add("hidden");
    }

    if (userRole !== 'teacher' && uid !== currentUser.id) {
        const teacherVid = document.getElementById("teacher-video");
        const teacherPh = document.getElementById("teacher-placeholder");
        if (teacherVid) {
            teacherVid.pause();
            teacherVid.srcObject = null;
        }
        if (teacherPh) teacherPh.classList.remove("hidden");
    }
}

function updateButtonStates() {
    btnMic.className = isAudioActive
        ? "inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition cursor-pointer"
        : "inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition cursor-pointer";
    micText.textContent = isAudioActive ? "میکروفون روشن" : "میکروفون خاموش";

    btnCam.className = isVideoActive
        ? "inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition cursor-pointer"
        : "inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition cursor-pointer";
    camText.textContent = isVideoActive ? "دوربین روشن" : "دوربین خاموش";
}

btnMic.addEventListener("click", async () => {
    if (!canBroadcast) return;
    if (isAudioActive) {
        disableAudioHardware();
    } else {
        await enableAudioHardware();
    }
    updateButtonStates();
});

btnCam.addEventListener("click", async () => {
    if (!canBroadcast) return;
    if (isVideoActive) {
        disableVideoHardware();
    } else {
        await enableVideoHardware();
    }
    updateButtonStates();
});

// ==================== مدیریت چت و لیست کاربران ====================
const messagesContainer = document.getElementById("messages-container");
const chatForm = document.getElementById("chat-form");
const chatInput = document.getElementById("chat-input");
const onlineCount = document.getElementById("online-count");
const onlineUsersList = document.getElementById("online-users-list");
const btnRaiseHand = document.getElementById("btn-raise-hand");

chatForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const text = chatInput.value.trim();
    if (!text || !socket || socket.readyState !== WebSocket.OPEN) return;

    socket.send(JSON.stringify({
        type: "chat",
        message: text
    }));
    chatInput.value = "";
});

btnRaiseHand.addEventListener("click", () => {
    if (socket && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: "raise_hand" }));
        addAlertMessage("✋ شما دست خود را برای اجازه بلند کردید.");
    }
});

function addChatMessage(data) {
    const isMe = data.sender_id === currentUser.id;
    const msgDiv = document.createElement("div");
    msgDiv.className = `flex flex-col ${isMe ? 'items-end' : 'items-start'}`;

    const bubble = document.createElement("div");
    bubble.className = `max-w-[80%] rounded-2xl px-3.5 py-2 text-xs leading-relaxed shadow-xs ${
        isMe ? 'bg-blue-600 text-white rounded-br-xs' : 'bg-white text-slate-800 border border-slate-200 rounded-bl-xs'
    }`;

    bubble.innerHTML = `
        <div class="flex items-center gap-1.5 mb-1 ${isMe ? 'text-blue-100' : 'text-slate-400'} text-[10px] font-bold">
            <span>${data.sender_name}</span>
            <span>•</span>
            <span>${data.time}</span>
        </div>
        <div>${data.message}</div>
    `;

    msgDiv.appendChild(bubble);
    messagesContainer.appendChild(msgDiv);
    messagesContainer.scrollTop = messagesContainer.scrollHeight;
}

function addSystemMessage(text) {
    const div = document.createElement("div");
    div.className = "text-center text-[11px] text-slate-500 py-1";
    div.textContent = text;
    messagesContainer.appendChild(div);
    messagesContainer.scrollTop = messagesContainer.scrollHeight;
}

function addAlertMessage(text) {
    const div = document.createElement("div");
    div.className = "p-2 bg-amber-50 border border-amber-200 text-amber-800 rounded-xl text-xs text-center font-bold";
    div.textContent = text;
    messagesContainer.appendChild(div);
    messagesContainer.scrollTop = messagesContainer.scrollHeight;
}

function updateOnlineUsers(users) {
    onlineCount.textContent = `${users.length} آنلاین`;
    onlineUsersList.innerHTML = "";

    users.forEach(u => {
        const li = document.createElement("li");
        li.className = "flex items-center justify-between p-2 rounded-xl bg-slate-50 border border-slate-100";

        let controls = "";
        if (userRole === "teacher" && u.role !== "teacher") {
            if (u.can_broadcast) {
                controls = `<button onclick="revokeBroadcast(${u.id})" class="text-[10px] px-2 py-0.5 bg-rose-100 hover:bg-rose-200 text-rose-700 rounded-lg font-bold transition cursor-pointer">لغو مجوز</button>`;
            } else {
                controls = `<button onclick="grantBroadcast(${u.id})" class="text-[10px] px-2 py-0.5 bg-blue-100 hover:bg-blue-200 text-blue-700 rounded-lg font-bold transition cursor-pointer">اجازه صحبت</button>`;
            }
        } else if (u.can_broadcast && u.role !== "teacher") {
            controls = `<span class="text-[10px] text-emerald-600 font-bold">دارای مجوز</span>`;
        }

        li.innerHTML = `
            <div class="flex items-center gap-2">
                <span class="w-2 h-2 rounded-full ${u.role === 'teacher' ? 'bg-blue-500' : 'bg-emerald-500'}"></span>
                <span class="font-bold text-slate-700">${u.name} ${u.id === currentUser.id ? '(شما)' : ''}</span>
            </div>
            <div>${controls}</div>
        `;
        onlineUsersList.appendChild(li);

        if (canBroadcast && u.id !== currentUser.id && !peerConnections[u.id]) {
            startBroadcastToPeer(u.id, u.role, u.name);
        }
    });
}

window.grantBroadcast = function(targetUserId) {
    if (socket && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({
            type: "grant_broadcast",
            target_user_id: targetUserId
        }));
    }
};

window.revokeBroadcast = function(targetUserId) {
    if (socket && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({
            type: "revoke_broadcast",
            target_user_id: targetUserId
        }));
    }
};

// ==================== پایش حضور و غیاب هوشمند ====================
let isWindowFocused = document.hasFocus();
window.addEventListener("focus", () => { isWindowFocused = true; });
window.addEventListener("blur", () => { isWindowFocused = false; });
document.addEventListener("visibilitychange", () => {
    isWindowFocused = !document.hidden;
});

function sendHeartbeat() {
    if (!currentUser || !currentUser.id || !classId) return;
    const heartbeatUrl = `/api/attendance/heartbeat?classroom_id=${classId}&user_id=${currentUser.id}&is_focused=${isWindowFocused}`;
    fetch(heartbeatUrl, { method: "POST" }).catch(() => {});
}

// ارسال بلافاصله در لود صفحه برای ثبت آنی ورود
sendHeartbeat();

// تکرار منظم هر ۵ ثانیه
setInterval(sendHeartbeat, 5000);

// ثبت رویداد خروج در هنگام بستن پنجره
window.addEventListener("beforeunload", () => {
    if (currentUser && currentUser.id && classId) {
        const leaveUrl = `/api/attendance/leave?classroom_id=${classId}&user_id=${currentUser.id}`;
        navigator.sendBeacon(leaveUrl);
    }
});

// کنترل مودال گزارش حضور و غیاب (ویژه استاد)
const btnAttendanceReport = document.getElementById("btn-attendance-report");
const attendanceModal = document.getElementById("attendance-modal");
const btnCloseModal = document.getElementById("btn-close-attendance-modal");
const btnModalDone = document.getElementById("btn-modal-done");
const attendanceTableBody = document.getElementById("attendance-table-body");

if (userRole === "teacher") {
    btnAttendanceReport.classList.remove("hidden");
    btnAttendanceReport.classList.add("flex");
}

btnAttendanceReport.addEventListener("click", async () => {
    attendanceModal.classList.remove("hidden");
    await loadAttendanceReport();
});

btnCloseModal.addEventListener("click", () => attendanceModal.classList.add("hidden"));
btnModalDone.addEventListener("click", () => attendanceModal.classList.add("hidden"));

async function loadAttendanceReport() {
    try {
        const res = await fetch(`/api/attendance/report/${classId}`);
        const result = await res.json();
        attendanceTableBody.innerHTML = "";

        const students = result.students || [];

        if (students.length === 0) {
            attendanceTableBody.innerHTML = `<tr><td colspan="6" class="py-4 text-center text-slate-400">هنوز دانش‌آموزی وارد کلاس نشده است.</td></tr>`;
            return;
        }

        students.forEach(item => {
            const tr = document.createElement("tr");
            const badgeClass = item.is_officially_present 
                ? 'bg-emerald-100 text-emerald-800' 
                : 'bg-rose-100 text-rose-800';

            tr.innerHTML = `
                <td class="py-2.5 pr-2 font-bold text-slate-800">${item.name}</td>
                <td class="py-2.5 text-center">
                    <span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${item.is_online ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-600'}">
                        ${item.is_online ? 'آنلاین' : 'آفلاین'}
                    </span>
                </td>
                <td class="py-2.5 text-emerald-600 font-bold">${item.active_formatted}</td>
                <td class="py-2.5 text-rose-500 font-bold">${item.idle_formatted}</td>
                <td class="py-2.5 text-center font-bold text-slate-700">${item.class_presence_pct}%</td>
                <td class="py-2.5 text-center">
                    <span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${badgeClass}">
                        ${item.official_status}
                    </span>
                </td>
            `;
            attendanceTableBody.appendChild(tr);
        });
    } catch (err) {
        console.error("خطا در دریافت گزارش حضور و غیاب:", err);
    }
}

// دکمه خروجی PDF گزارش حضور و غیاب
window.downloadAttendancePdfReport = function() {
    window.open(`/api/attendance/report/${classId}/pdf`, '_blank');
};

// رفع محدودیت اتوپلی صدا در مرورگر با اولین کلیک
document.addEventListener("click", () => {
    const tVid = document.getElementById("teacher-video");
    const sVid = document.getElementById("student-video");
    if (tVid && tVid.srcObject) tVid.play().catch(() => {});
    if (sVid && sVid.srcObject) sVid.play().catch(() => {});
}, { once: true });

// شروع اتصال وب‌سوکت
connectWebSocket();
