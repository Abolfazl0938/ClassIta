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
let canDrawOnBoard = (userRole === 'teacher');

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

// ==================== سوئیچ نمای استریم / تخته ====================
const tabStream = document.getElementById("view-tab-stream");
const tabBoard = document.getElementById("view-tab-board");
const mediaStage = document.getElementById("media-stage");
const boardContainer = document.getElementById("board-container");
const messagesContainer = document.getElementById("messages-container");

tabStream.addEventListener("click", () => {
    tabStream.className = "px-2.5 py-1 rounded-lg bg-white text-blue-600 shadow-xs transition cursor-pointer";
    tabBoard.className = "px-2.5 py-1 rounded-lg text-slate-600 hover:text-slate-800 transition cursor-pointer flex items-center gap-1";
    mediaStage.classList.remove("hidden");
    boardContainer.classList.add("hidden");
    messagesContainer.classList.remove("hidden");
});

tabBoard.addEventListener("click", () => {
    tabBoard.className = "px-2.5 py-1 rounded-lg bg-white text-blue-600 shadow-xs transition cursor-pointer flex items-center gap-1";
    tabStream.className = "px-2.5 py-1 rounded-lg text-slate-600 hover:text-slate-800 transition cursor-pointer";
    mediaStage.classList.add("hidden");
    boardContainer.classList.remove("hidden");
    boardContainer.classList.add("flex");
    messagesContainer.classList.add("hidden");
    resizeCanvas();
    redrawCurrentSlide();
});

// ==================== مدیریت چند اسلایدی تخته و نقاشی ====================
const canvas = document.getElementById("whiteboard");
const ctx = canvas.getContext("2d");
const boardIndicator = document.getElementById("board-permission-indicator");
const boardToolsPanel = document.getElementById("board-tools-panel");
const strokeWidthSelect = document.getElementById("board-stroke-width");
const btnEraser = document.getElementById("btn-tool-eraser");
const btnClearBoard = document.getElementById("btn-board-clear");
const btnDownloadBoardPng = document.getElementById("btn-download-board-png");
const btnDownloadBoardPdf = document.getElementById("btn-download-board-pdf");
const colorButtons = document.querySelectorAll(".color-btn");

const btnPrevSlide = document.getElementById("btn-prev-slide");
const btnNextSlide = document.getElementById("btn-next-slide");
const btnAddSlide = document.getElementById("btn-add-slide");
const slideNumberDisplay = document.getElementById("slide-number-display");

let currentSlideIndex = 0;
// ساختار: { 0: [strokes], 1: [strokes] }
let slidesData = { 0: [] };

let isDrawing = false;
let currentColor = "#0f172a";
let currentWidth = 4;
let isEraserMode = false;
let currentStroke = null;

if (userRole === "teacher") {
    btnAddSlide.classList.remove("hidden");
}

function updateSlideNavUI() {
    const totalSlides = Object.keys(slidesData).length;
    slideNumberDisplay.textContent = `صفحه ${currentSlideIndex + 1} از ${totalSlides}`;
}

function updateBoardPermissionUI() {
    if (canDrawOnBoard) {
        boardIndicator.textContent = "مجوز نوشتن فعال است ✍️";
        boardIndicator.className = "text-[10px] sm:text-[11px] px-2 py-1 rounded-lg font-bold bg-emerald-100 text-emerald-700 whitespace-nowrap";
        boardToolsPanel.classList.remove("hidden");
        boardToolsPanel.classList.add("flex");
        canvas.style.cursor = "crosshair";
    } else {
        boardIndicator.textContent = "فقط مشاهده";
        boardIndicator.className = "text-[10px] sm:text-[11px] px-2 py-1 rounded-lg font-bold bg-slate-100 text-slate-600 whitespace-nowrap";
        boardToolsPanel.classList.add("hidden");
        boardToolsPanel.classList.remove("flex");
        canvas.style.cursor = "not-allowed";
    }
}

function resizeCanvas() {
    if (!canvas.parentElement) return;
    const rect = canvas.parentElement.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
        canvas.width = rect.width;
        canvas.height = rect.height;
    }
}
window.addEventListener("resize", () => {
    resizeCanvas();
    redrawCurrentSlide();
});

function drawSegment(x1, y1, x2, y2, color, width, isEraser) {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(x1 * canvas.width, y1 * canvas.height);
    ctx.lineTo(x2 * canvas.width, y2 * canvas.height);
    ctx.strokeStyle = isEraser ? "#ffffff" : color;
    ctx.lineWidth = width;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.stroke();
    ctx.restore();
}

function redrawCurrentSlide() {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const strokes = slidesData[currentSlideIndex] || [];
    strokes.forEach(stroke => {
        if (!stroke.points || stroke.points.length < 2) return;
        for (let i = 1; i < stroke.points.length; i++) {
            drawSegment(
                stroke.points[i - 1].x,
                stroke.points[i - 1].y,
                stroke.points[i].x,
                stroke.points[i].y,
                stroke.color,
                stroke.width,
                stroke.isEraser
            );
        }
    });
    updateSlideNavUI();
}

function getPos(e) {
    const rect = canvas.getBoundingClientRect();
    const clientX = e.touches ? e.touches[0].clientX : e.clientX;
    const clientY = e.touches ? e.touches[0].clientY : e.clientY;
    return {
        x: Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)),
        y: Math.max(0, Math.min(1, (clientY - rect.top) / rect.height))
    };
}

function startDrawing(e) {
    if (!canDrawOnBoard) return;
    isDrawing = true;
    const pos = getPos(e);
    currentStroke = {
        color: currentColor,
        width: currentWidth,
        isEraser: isEraserMode,
        points: [pos]
    };
    if (e.cancelable && e.touches) e.preventDefault();
}

function drawMove(e) {
    if (!isDrawing || !canDrawOnBoard || !currentStroke) return;
    const pos = getPos(e);
    const lastPos = currentStroke.points[currentStroke.points.length - 1];

    currentStroke.points.push(pos);
    drawSegment(lastPos.x, lastPos.y, pos.x, pos.y, currentStroke.color, currentStroke.width, currentStroke.isEraser);

    if (socket && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({
            type: "board_draw",
            slide_index: currentSlideIndex,
            stroke: {
                color: currentStroke.color,
                width: currentStroke.width,
                isEraser: currentStroke.isEraser,
                points: [lastPos, pos]
            }
        }));
    }

    if (e.cancelable && e.touches) e.preventDefault();
}

function stopDrawing() {
    if (!isDrawing) return;
    isDrawing = false;
    if (currentStroke && currentStroke.points.length > 1) {
        if (!slidesData[currentSlideIndex]) slidesData[currentSlideIndex] = [];
        slidesData[currentSlideIndex].push(currentStroke);
    }
    currentStroke = null;
}

canvas.addEventListener("mousedown", startDrawing);
canvas.addEventListener("mousemove", drawMove);
canvas.addEventListener("mouseup", stopDrawing);
canvas.addEventListener("mouseleave", stopDrawing);

canvas.addEventListener("touchstart", startDrawing, { passive: false });
canvas.addEventListener("touchmove", drawMove, { passive: false });
canvas.addEventListener("touchend", stopDrawing);

colorButtons.forEach(btn => {
    btn.addEventListener("click", () => {
        isEraserMode = false;
        btnEraser.className = "px-2 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-bold transition flex items-center gap-1 cursor-pointer";
        currentColor = btn.getAttribute("data-color");
        colorButtons.forEach(b => b.classList.remove("ring-2", "ring-offset-1", "ring-blue-500"));
        btn.classList.add("ring-2", "ring-offset-1", "ring-blue-500");
    });
});

btnEraser.addEventListener("click", () => {
    isEraserMode = !isEraserMode;
    if (isEraserMode) {
        btnEraser.className = "px-2 py-1 bg-rose-500 text-white rounded-lg text-xs font-bold transition flex items-center gap-1 cursor-pointer";
        colorButtons.forEach(b => b.classList.remove("ring-2", "ring-offset-1", "ring-blue-500"));
    } else {
        btnEraser.className = "px-2 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-bold transition flex items-center gap-1 cursor-pointer";
        colorButtons[0].classList.add("ring-2", "ring-offset-1", "ring-blue-500");
        currentColor = colorButtons[0].getAttribute("data-color");
    }
});

strokeWidthSelect.addEventListener("change", (e) => {
    currentWidth = parseInt(e.target.value) || 4;
});

btnClearBoard.addEventListener("click", () => {
    if (!canDrawOnBoard) return;
    if (confirm("آیا از پاک‌کردن محتوای این صفحه برای همه مطمئن هستید؟")) {
        slidesData[currentSlideIndex] = [];
        redrawCurrentSlide();
        if (socket && socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({
                type: "board_clear",
                slide_index: currentSlideIndex
            }));
        }
    }
});

// سوئیچ اسلایدها توسط استاد
btnPrevSlide.addEventListener("click", () => {
    if (currentSlideIndex > 0) {
        currentSlideIndex--;
        redrawCurrentSlide();
        if (userRole === "teacher" && socket && socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({ type: "board_change_slide", slide_index: currentSlideIndex }));
        }
    }
});

btnNextSlide.addEventListener("click", () => {
    const total = Object.keys(slidesData).length;
    if (currentSlideIndex < total - 1) {
        currentSlideIndex++;
        redrawCurrentSlide();
        if (userRole === "teacher" && socket && socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({ type: "board_change_slide", slide_index: currentSlideIndex }));
        }
    }
});

btnAddSlide.addEventListener("click", () => {
    if (userRole !== "teacher") return;
    const total = Object.keys(slidesData).length;
    slidesData[total] = [];
    currentSlideIndex = total;
    redrawCurrentSlide();
    if (socket && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: "board_change_slide", slide_index: currentSlideIndex }));
    }
});

// دانلود تک صفحه PNG
btnDownloadBoardPng.addEventListener("click", () => {
    const link = document.createElement("a");
    link.download = `whiteboard-slide-${currentSlideIndex + 1}.png`;
    link.href = canvas.toDataURL("image/png");
    link.click();
});

// دانلود یکجای تمام اسلایدها در فایل PDF
btnDownloadBoardPdf.addEventListener("click", () => {
    try {
        const { jsPDF } = window.jspdf;
        const pdf = new jsPDF('landscape', 'px', [canvas.width || 1200, canvas.height || 700]);

        // ایجاد کانواس موقت در پس‌زمینه برای رندر تمیز هر صفحه
        const offCanvas = document.createElement("canvas");
        offCanvas.width = canvas.width || 1200;
        offCanvas.height = canvas.height || 700;
        const offCtx = offCanvas.getContext("2d");

        const slideKeys = Object.keys(slidesData).map(k => parseInt(k)).sort((a, b) => a - b);

        slideKeys.forEach((key, index) => {
            if (index > 0) {
                pdf.addPage([offCanvas.width, offCanvas.height], 'landscape');
            }

            // رسم پس‌زمینه سفید
            offCtx.fillStyle = "#ffffff";
            offCtx.fillRect(0, 0, offCanvas.width, offCanvas.height);

            const strokes = slidesData[key] || [];
            strokes.forEach(stroke => {
                if (!stroke.points || stroke.points.length < 2) return;
                for (let i = 1; i < stroke.points.length; i++) {
                    offCtx.save();
                    offCtx.beginPath();
                    offCtx.moveTo(stroke.points[i - 1].x * offCanvas.width, stroke.points[i - 1].y * offCanvas.height);
                    offCtx.lineTo(stroke.points[i].x * offCanvas.width, stroke.points[i].y * offCanvas.height);
                    offCtx.strokeStyle = stroke.isEraser ? "#ffffff" : stroke.color;
                    offCtx.lineWidth = stroke.width;
                    offCtx.lineCap = "round";
                    offCtx.lineJoin = "round";
                    offCtx.stroke();
                    offCtx.restore();
                }
            });

            // افزودن شماره صفحه پایین اسلاید در PDF
            offCtx.fillStyle = "#64748b";
            offCtx.font = "14px Vazirmatn, sans-serif";
            offCtx.fillText(`کلاسیتا - صفحه ${index + 1} از ${slideKeys.length}`, 20, offCanvas.height - 20);

            const imgData = offCanvas.toDataURL("image/jpeg", 0.95);
            pdf.addImage(imgData, 'JPEG', 0, 0, offCanvas.width, offCanvas.height);
        });

        pdf.save(`Whiteboard-${classTitle.replace(/\s+/g, '_')}-${Date.now()}.pdf`);
    } catch (e) {
        console.error("خطا در ایجاد PDF:", e);
        alert("خطا در ذخیره PDF تخته رخ داد.");
    }
});

// ==================== مدیریت وب‌سوکت ====================
const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
const wsUrl = `${protocol}//${window.location.host}/ws/class/${classId}?user_id=${currentUser.id}&name=${encodeURIComponent(userDisplayName)}&role=${userRole}`;

let socket = null;

function connectWebSocket() {
    socket = new WebSocket(wsUrl);

    socket.onopen = () => {
        addSystemMessage("ارتباط زنده با کلاس برقرار شد.");
        sendHeartbeat();
    };

    socket.onmessage = async (event) => {
        const data = JSON.parse(event.data);

        if (data.type === "init_state") {
            canBroadcast = (userRole === "teacher") || data.can_broadcast;
            canDrawOnBoard = (userRole === "teacher") || data.can_draw;
            updateMediaControlsVisibility();
            updateBoardPermissionUI();

            if (data.board_state) {
                currentSlideIndex = data.board_state.current_slide || 0;
                if (data.board_state.slides) {
                    slidesData = data.board_state.slides;
                }
                resizeCanvas();
                redrawCurrentSlide();
            }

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
        } else if (data.type === "board_permission_granted") {
            canDrawOnBoard = true;
            updateBoardPermissionUI();
            addAlertMessage("🖍️ استاد به شما مجوز نوشتن روی تخته را داد.");
        } else if (data.type === "board_permission_revoked") {
            canDrawOnBoard = false;
            updateBoardPermissionUI();
            addAlertMessage("🔒 مجوز نوشتن شما روی تخته لغو شد.");
        } else if (data.type === "board_slide_changed") {
            currentSlideIndex = data.slide_index;
            if (!slidesData[currentSlideIndex]) slidesData[currentSlideIndex] = [];
            resizeCanvas();
            redrawCurrentSlide();
        } else if (data.type === "board_draw") {
            const slideIdx = data.slide_index || 0;
            if (!slidesData[slideIdx]) slidesData[slideIdx] = [];
            slidesData[slideIdx].push(data.stroke);

            if (slideIdx === currentSlideIndex && data.stroke && data.stroke.points && data.stroke.points.length >= 2) {
                const pts = data.stroke.points;
                drawSegment(
                    pts[0].x, pts[0].y,
                    pts[1].x, pts[1].y,
                    data.stroke.color,
                    data.stroke.width,
                    data.stroke.isEraser
                );
            }
        } else if (data.type === "board_clear") {
            const slideIdx = data.slide_index || 0;
            slidesData[slideIdx] = [];
            if (slideIdx === currentSlideIndex) {
                redrawCurrentSlide();
                addSystemMessage(`🧹 صفحه ${slideIdx + 1} تخته پاکسازی شد.`);
            }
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

// ==================== کنترل WebRTC و استریم ====================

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
        ? "inline-flex items-center gap-1 px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition cursor-pointer"
        : "inline-flex items-center gap-1 px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition cursor-pointer";
    micText.textContent = isAudioActive ? "میکروفون روشن" : "میکروفون خاموش";

    btnCam.className = isVideoActive
        ? "inline-flex items-center gap-1 px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition cursor-pointer"
        : "inline-flex items-center gap-1 px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition cursor-pointer";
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

// ==================== مدیریت حاضرین و مودال ====================
const headerUsersCount = document.getElementById("header-users-count");
const onlineCountBadge = document.getElementById("online-count-badge");
const onlineUsersList = document.getElementById("online-users-list");
const modalUsersList = document.getElementById("modal-users-list");
const modalUsersCount = document.getElementById("modal-users-count");
const usersModal = document.getElementById("users-modal");
const btnOpenUsersModal = document.getElementById("btn-open-users-modal");
const btnCloseUsersModal = document.getElementById("btn-close-users-modal");
const btnCloseUsersModalBottom = document.getElementById("btn-close-users-modal-bottom");

btnOpenUsersModal.addEventListener("click", () => usersModal.classList.remove("hidden"));
btnCloseUsersModal.addEventListener("click", () => usersModal.classList.add("hidden"));
btnCloseUsersModalBottom.addEventListener("click", () => usersModal.classList.add("hidden"));

function updateOnlineUsers(users) {
    const countText = `${users.length} نفر`;
    if (headerUsersCount) headerUsersCount.textContent = users.length;
    if (onlineCountBadge) onlineCountBadge.textContent = countText;
    if (modalUsersCount) modalUsersCount.textContent = countText;

    const renderList = (container) => {
        if (!container) return;
        container.innerHTML = "";
        users.forEach(u => {
            const li = document.createElement("li");
            li.className = "flex flex-col gap-1.5 p-2 rounded-xl bg-slate-50 border border-slate-200 shadow-2xs";

            let controls = "";
            if (userRole === "teacher" && u.role !== "teacher") {
                const micBtn = u.can_broadcast 
                    ? `<button onclick="revokeBroadcast(${u.id})" class="text-[10px] px-2 py-0.5 bg-rose-100 hover:bg-rose-200 text-rose-700 rounded-lg font-bold transition cursor-pointer">اجازه صوت و تصویر</button>`
                    : `<button onclick="grantBroadcast(${u.id})" class="text-[10px] px-2 py-0.5 bg-blue-100 hover:bg-blue-200 text-blue-700 rounded-lg font-bold transition cursor-pointer">اجازه صوت و تصویر</button>`;

                const boardBtn = u.can_draw
                    ? `<button onclick="revokeBoard(${u.id})" class="text-[10px] px-2 py-0.5 bg-amber-100 hover:bg-amber-200 text-amber-800 rounded-lg font-bold transition cursor-pointer">لغو تخته</button>`
                    : `<button onclick="grantBoard(${u.id})" class="text-[10px] px-2 py-0.5 bg-emerald-100 hover:bg-emerald-200 text-emerald-700 rounded-lg font-bold transition cursor-pointer">اجازه تخته</button>`;

                controls = `<div class="flex items-center gap-1">${micBtn}${boardBtn}</div>`;
            } else if (u.role !== "teacher") {
                const badges = [];
                if (u.can_broadcast) badges.push(`<span class="text-[10px] text-blue-600 font-bold">صوت</span>`);
                if (u.can_draw) badges.push(`<span class="text-[10px] text-emerald-600 font-bold">تخته</span>`);
                controls = `<div class="flex items-center gap-1">${badges.join(' • ')}</div>`;
            }

            li.innerHTML = `
                <div class="flex items-center justify-between">
                    <div class="flex items-center gap-1.5">
                        <span class="w-2 h-2 rounded-full ${u.role === 'teacher' ? 'bg-blue-500' : 'bg-emerald-500'}"></span>
                        <span class="font-bold text-slate-700">${u.name} ${u.id === currentUser.id ? '(شما)' : ''}</span>
                    </div>
                    ${controls}
                </div>
            `;
            container.appendChild(li);
        });
    };

    renderList(onlineUsersList);
    renderList(modalUsersList);

    users.forEach(u => {
        if (canBroadcast && u.id !== currentUser.id && !peerConnections[u.id]) {
            startBroadcastToPeer(u.id, u.role, u.name);
        }
    });
}

window.grantBroadcast = function(targetUserId) {
    if (socket && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: "grant_broadcast", target_user_id: targetUserId }));
    }
};

window.revokeBroadcast = function(targetUserId) {
    if (socket && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: "revoke_broadcast", target_user_id: targetUserId }));
    }
};

window.grantBoard = function(targetUserId) {
    if (socket && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: "grant_board", target_user_id: targetUserId }));
    }
};

window.revokeBoard = function(targetUserId) {
    if (socket && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: "revoke_board", target_user_id: targetUserId }));
    }
};

// ==================== مدیریت چت ====================
const messagesContainerEl = document.getElementById("messages-container");
const chatForm = document.getElementById("chat-form");
const chatInput = document.getElementById("chat-input");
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
    messagesContainerEl.appendChild(msgDiv);
    messagesContainerEl.scrollTop = messagesContainerEl.scrollHeight;
}

function addSystemMessage(text) {
    const div = document.createElement("div");
    div.className = "text-center text-[11px] text-slate-500 py-1";
    div.textContent = text;
    messagesContainerEl.appendChild(div);
    messagesContainerEl.scrollTop = messagesContainerEl.scrollHeight;
}

function addAlertMessage(text) {
    const div = document.createElement("div");
    div.className = "p-2 bg-amber-50 border border-amber-200 text-amber-800 rounded-xl text-xs text-center font-bold";
    div.textContent = text;
    messagesContainerEl.appendChild(div);
    messagesContainerEl.scrollTop = messagesContainerEl.scrollHeight;
}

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

sendHeartbeat();
setInterval(sendHeartbeat, 5000);

window.addEventListener("beforeunload", () => {
    if (currentUser && currentUser.id && classId) {
        const leaveUrl = `/api/attendance/leave?classroom_id=${classId}&user_id=${currentUser.id}`;
        navigator.sendBeacon(leaveUrl);
    }
});

// کنترل مودال گزارش حضور و غیاب استاد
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

window.downloadAttendancePdfReport = function() {
    window.open(`/api/attendance/report/${classId}/pdf`, '_blank');
};

document.addEventListener("click", () => {
    const tVid = document.getElementById("teacher-video");
    const sVid = document.getElementById("student-video");
    if (tVid && tVid.srcObject) tVid.play().catch(() => {});
    if (sVid && sVid.srcObject) sVid.play().catch(() => {});
}, { once: true });

connectWebSocket();
