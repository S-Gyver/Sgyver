/**
 * ====================================================
 * 🎯 Gyver Quiz - Engine & Core Logic
 * ====================================================
 */

// Global State
let quizzesList = [];
let currentQuiz = null;
let currentMode = 'list'; // 'list', 'builder', 'taker', 'result', 'analytics'
let isSupabaseTableAvailable = true;

// Student Exam State
let currentStudent = { name: '', room: '', startTime: null };
let studentAnswers = {}; // { questionId: value | [values] }
let examTimerInterval = null;
let remainingSeconds = 0;
let lastExamResult = null;
let lastQuizResult = null;
let activeExamQuestions = [];


// 🌟 SweetAlert2 Cyber Dialog Helpers
function getCyberSwal() {
    if (typeof Swal !== 'undefined') {
        return Swal.mixin({
            background: 'rgba(15, 23, 42, 0.96)',
            color: '#f8fafc',
            customClass: {
                popup: 'cyber-swal-popup border-quiz',
                confirmButton: 'btn btn-quiz-glow px-4 py-2 fw-bold',
                cancelButton: 'btn btn-outline-secondary px-4 py-2 text-white me-2'
            },
            buttonsStyling: false
        });
    }
    return null;
}

function getCyberToast() {
    if (typeof Swal !== 'undefined') {
        return Swal.mixin({
            toast: true,
            position: 'top-end',
            showConfirmButton: false,
            timer: 2400,
            timerProgressBar: true,
            background: 'rgba(15, 23, 42, 0.96)',
            color: '#f8fafc',
            customClass: {
                popup: 'cyber-swal-popup border-quiz'
            }
        });
    }
    return null;
}

// Initialize on Load
document.addEventListener('DOMContentLoaded', async () => {
    parseUrlParams();
    await initQuizStorage();

    if (currentMode === 'taker' && currentQuiz) {
        renderTakerView();
    } else if (currentMode === 'analytics' && currentQuiz) {
        renderAnalyticsView();
    } else if (currentMode === 'builder' && currentQuiz) {
        renderBuilderView();
    } else {
        renderQuizListView();
    }
});

/**
 * อ่าน Query Params จาก URL
 */
function parseUrlParams() {
    const params = new URLSearchParams(window.location.search);
    const quizId = params.get('id');
    const mode = params.get('mode');

    if (mode && ['list', 'builder', 'taker', 'result', 'analytics'].includes(mode)) {
        currentMode = mode;
    } else if (quizId) {
        currentMode = 'taker'; // Default mode if only quiz ID is passed
    }

    window.activeQuizId = quizId;
}

/**
 * 🗄️ Storage Engine (Supabase + LocalStorage Fallback)
 */
async function initQuizStorage() {
    const localList = getLocalQuizzes();
    quizzesList = [...localList];

    let remoteData = null;

    if (window.supabaseClient && isSupabaseTableAvailable) {
        try {
            const { data, error } = await window.supabaseClient
                .from('gyver_quizzes')
                .select('id, title, description, schema, created_at, updated_at')
                .order('created_at', { ascending: false })
                .limit(50);

            if (!error && Array.isArray(data)) {
                remoteData = data;
            }
        } catch (e) {
            console.warn('Supabase client quiz fetch failed, trying anon fallback', e);
        }
    }

    // Fallback: if authenticated session JWT is stale, fetch public gyver_quizzes via anon key
    if (!remoteData && window.SUPABASE_URL && window.SUPABASE_KEY) {
        try {
            const res = await fetch(
                `${window.SUPABASE_URL}/rest/v1/gyver_quizzes?select=id,title,description,schema,created_at,updated_at&order=created_at.desc&limit=50`,
                {
                    headers: {
                        apikey: window.SUPABASE_KEY,
                        Authorization: `Bearer ${window.SUPABASE_KEY}`
                    }
                }
            );
            if (res.ok) {
                const parsed = await res.json();
                if (Array.isArray(parsed)) remoteData = parsed;
            }
        } catch (e) {
            isSupabaseTableAvailable = false;
            console.info('ℹ️ Operating Quiz engine on LocalStorage.');
        }
    }

    if (Array.isArray(remoteData)) {
        const mappedRemote = remoteData.map(item => ({
            id: item.id,
            title: item.title,
            description: item.description,
            questions: Array.isArray(item.schema) ? item.schema : (item.schema?.questions || []),
            variants: item.schema?.variants || [],
            settings: item.schema?.settings || {
                passingScore: 70,
                timeLimit: 15,
                certEnabled: true,
                showAnswers: true
            },
            createdAt: item.created_at,
            updatedAt: item.updated_at
        }));

        // Merge Supabase quizzes with local-only quizzes (never wipe existing local quizzes)
        const remoteIds = new Set(mappedRemote.map(q => q.id));
        const localOnly = localList.filter(q => q && q.id && !remoteIds.has(q.id));
        quizzesList = [...mappedRemote, ...localOnly];
        saveLocalQuizzes(quizzesList);
    }

    // Auto-seed Python 20 exam if not present
    const hasPythonQuiz = quizzesList.some(q => q.id === 'quiz_python_20' || (q.title && q.title.includes('Python')));
    if (!hasPythonQuiz && typeof parseRawQuizText === 'function' && typeof getPythonExamPresetText === 'function') {
        const pythonQuestions = parseRawQuizText(getPythonExamPresetText(), 1);
        if (pythonQuestions && pythonQuestions.length >= 20) {
            const pythonQuiz = {
                id: 'quiz_python_20',
                title: 'แบบทดสอบภาษา Python พื้นฐาน (20 ข้อ)',
                description: 'ทดสอบความรู้ภาษา Python: คำสั่งพื้นฐาน ตัวแปร โอเปอเรเตอร์ if-else และลูป while พร้อมโจทย์วิเคราะห์โค้ด',
                settings: {
                    passingScore: 70,
                    timeLimit: 20,
                    certEnabled: true,
                    showAnswers: true,
                    poolEnabled: true,
                    poolCount: 20
                },
                questions: pythonQuestions,
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString()
            };
            quizzesList.unshift(pythonQuiz);
            saveLocalQuizzes(quizzesList);
        }
    }

    // Set currentQuiz if ID present
    if (window.activeQuizId) {
        currentQuiz = quizzesList.find(q => q.id === window.activeQuizId) || null;
    }
}

function getLocalQuizzes() {
    try {
        const raw = localStorage.getItem('gyver_local_quizzes');
        return raw ? JSON.parse(raw) : [];
    } catch (e) {
        return [];
    }
}

function saveLocalQuizzes(list) {
    try {
        localStorage.setItem('gyver_local_quizzes', JSON.stringify(list));
    } catch (e) {
        console.error('Failed to save quizzes to localStorage', e);
    }
}

function getLocalQuizResponses(quizId) {
    try {
        const raw = localStorage.getItem(`gyver_quiz_responses_${quizId}`);
        return raw ? JSON.parse(raw) : [];
    } catch (e) {
        return [];
    }
}

function saveLocalQuizResponses(quizId, responses) {
    try {
        localStorage.setItem(`gyver_quiz_responses_${quizId}`, JSON.stringify(responses));
    } catch (e) {
        console.error('Failed to save quiz responses', e);
    }
}

async function syncQuizToSupabase(quiz) {
    if (!window.supabaseClient || !isSupabaseTableAvailable) return;
    try {
        const payload = {
            id: quiz.id,
            title: quiz.title,
            description: quiz.description,
            schema: {
                questions: quiz.questions,
                variants: quiz.variants || [],
                settings: quiz.settings
            },
            updated_at: new Date().toISOString()
        };
        await window.supabaseClient.from('gyver_quizzes').upsert(payload);
    } catch (e) {
        console.warn('Supabase sync skipped, stored locally', e);
    }
}

// ====================================================
// 1. List View (รายการแบบทดสอบทั้งหมด)
// ====================================================

function renderQuizListView() {
    stopTimer();
    hideAllViews();
    const container = document.getElementById('view-list-container');
    if (container) container.classList.remove('d-none');
    updateUrlQuery(null, 'list');

    const grid = document.getElementById('quiz-grid');
    if (!grid) return;
    grid.innerHTML = '';

    if (quizzesList.length === 0) {
        grid.innerHTML = `
            <div class="col-12 text-center py-5">
                <i class="bi bi-patch-question text-subtle fs-1"></i>
                <p class="text-subtle mt-2">ยังไม่มีแบบทดสอบ คุณสามารถสร้างควิซแรกได้ทันที</p>
                <button class="btn btn-quiz-glow px-4 py-2 mt-2" onclick="createNewQuiz()">
                    <i class="bi bi-plus-circle-fill me-2"></i>สร้างแบบทดสอบแรก
                </button>
            </div>
        `;
        return;
    }

    quizzesList.forEach(quiz => {
        const responses = getLocalQuizResponses(quiz.id);
        const respCount = responses.length;
        const totalPoints = (quiz.questions || []).reduce((sum, q) => sum + (q.points !== undefined ? Number(q.points) : 1), 0);
        const timeLimit = quiz.settings?.timeLimit ? `${quiz.settings.timeLimit} นาที` : 'ไม่จำกัดเวลา';

        const hasVariants = Array.isArray(quiz.variants) && quiz.variants.length > 0;

        const col = document.createElement('div');
        col.className = 'col-12 col-md-6 col-lg-4';
        col.innerHTML = `
            <div class="cyber-card border-quiz-accent h-100 d-flex flex-column justify-content-between">
                <div>
                    <div class="d-flex justify-content-between align-items-start mb-2 flex-wrap gap-1">
                        <div class="d-flex gap-1 flex-wrap">
                            <span class="badge bg-danger-subtle text-danger border border-danger-subtle px-2 py-1 small" style="background: rgba(236,72,153,0.15) !important; color: #f472b6 !important;">
                                <i class="bi bi-card-checklist me-1"></i>${quiz.questions ? quiz.questions.length : 0} ข้อ (${totalPoints} คะแนน)
                            </span>
                            ${hasVariants ? `<span class="badge bg-warning-subtle text-warning border border-warning-subtle px-2 py-1 small"><i class="bi bi-shield-lock-fill me-1"></i>${quiz.variants.length} ชุดสลับช้อยส์</span>` : ''}
                        </div>
                        <span class="badge bg-success-subtle text-success border border-success-subtle px-2 py-1 small">
                            <i class="bi bi-people-fill me-1"></i>${respCount} คนทำ
                        </span>
                    </div>
                    <h5 class="fw-bold text-white text-truncate mb-2" title="${escapeHtml(quiz.title)}">
                        ${escapeHtml(quiz.title || 'แบบทดสอบไม่มีชื่อ')}
                    </h5>
                    <p class="text-subtle small mb-3 text-truncate-2" style="min-height: 38px;">
                        ${escapeHtml(quiz.description || 'ไม่มีคำอธิบาย')}
                    </p>
                    <div class="d-flex gap-2 text-subtle small mb-3">
                        <span><i class="bi bi-stopwatch me-1 text-warning"></i>${timeLimit}</span>
                        <span><i class="bi bi-award me-1 text-quiz"></i>ผ่าน ${quiz.settings?.passingScore || 70}%</span>
                    </div>
                </div>
                <div>
                    <!-- Live Lobby Anti-Cheating Entrance Button -->
                    <a href="quiz_lobby.html?quizId=${quiz.id}" class="btn btn-sm btn-quiz-glow w-100 mb-2 fw-bold text-decoration-none text-center">
                        <i class="bi bi-broadcast-pin me-1"></i>เปิดห้องสอบสด (Live Lobby 20 ชุด)
                    </a>

                    <div class="border-top border-secondary pt-3 d-flex flex-wrap gap-2 justify-content-between">
                        <div class="btn-group btn-group-sm">
                            <button class="btn btn-outline-quiz" onclick="startQuizFromList('${quiz.id}')" title="เข้าทำข้อสอบเดี่ยว">
                                <i class="bi bi-play-fill me-1"></i>ทำข้อสอบ
                            </button>
                            <button class="btn btn-outline-secondary text-white" onclick="editQuiz('${quiz.id}')" title="แก้ไขข้อสอบ">
                                <i class="bi bi-pencil-square me-1"></i>แก้ไข
                            </button>
                            <button class="btn btn-outline-info" onclick="viewQuizAnalytics('${quiz.id}')" title="ดูผลคะแนน">
                                <i class="bi bi-bar-chart-fill me-1"></i>คะแนน
                            </button>
                        </div>
                        <div class="d-flex gap-1">
                            <button class="btn btn-sm btn-outline-quiz" onclick="openShareModalForId('${quiz.id}')" title="แชร์ข้อสอบ / QR Code">
                                <i class="bi bi-qr-code-scan"></i>
                            </button>
                            <button class="btn btn-sm btn-outline-danger" onclick="deleteQuiz('${quiz.id}')" title="ลบแบบทดสอบ">
                                <i class="bi bi-trash-fill"></i>
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        `;
        grid.appendChild(col);
    });
}

function createNewQuiz() {
    const newQuiz = {
        id: generateId(),
        title: 'แบบทดสอบใหม่',
        description: 'คำชี้แจง: ให้นักเรียนเลือกคำตอบที่ถูกต้องที่สุดเพียงข้อเดียว มีเวลาทำตามที่กำหนด',
        settings: {
            passingScore: 70,
            timeLimit: 15,
            certEnabled: true,
            showAnswers: true,
            poolEnabled: true,
            poolCount: 20
        },
        questions: [
            
        ],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
    };

    quizzesList.unshift(newQuiz);
    saveLocalQuizzes(quizzesList);
    syncQuizToSupabase(newQuiz);

    currentQuiz = newQuiz;
    window.activeQuizId = newQuiz.id;
    renderBuilderView();
}

function editQuiz(quizId) {
    currentQuiz = quizzesList.find(q => q.id === quizId);
    if (currentQuiz) {
        window.activeQuizId = currentQuiz.id;
        renderBuilderView();
    }
}

async function deleteQuiz(quizId) {
    const swal = getCyberSwal();
    if (swal) {
        const result = await swal.fire({
            title: 'ยืนยันการลบแบบทดสอบ?',
            text: 'ข้อมูลคำตอบ สถิติ และผลคะแนนทั้งหมดจะถูกลบถาวร',
            icon: 'warning',
            showCancelButton: true,
            confirmButtonText: '<i class="bi bi-trash-fill me-1"></i> ลบแบบทดสอบ',
            cancelButtonText: 'ยกเลิก',
            customClass: {
                popup: 'cyber-swal-popup border-quiz',
                confirmButton: 'btn btn-danger px-4 py-2 fw-bold me-2',
                cancelButton: 'btn btn-outline-secondary px-4 py-2 text-white'
            }
        });
        if (!result.isConfirmed) return;
    } else if (!confirm('คุณแน่ใจหรือไม่ว่าต้องการลบแบบทดสอบนี้? ข้อมูลคำตอบและคะแนนทั้งหมดจะถูกลบด้วย')) {
        return;
    }

    quizzesList = quizzesList.filter(q => q.id !== quizId);
    saveLocalQuizzes(quizzesList);
    try {
        localStorage.removeItem(`gyver_quiz_responses_${quizId}`);
    } catch (e) {}

    if (window.supabaseClient && isSupabaseTableAvailable) {
        window.supabaseClient.from('gyver_quizzes').delete().eq('id', quizId).then();
    }

    const toast = getCyberToast();
    if (toast) {
        toast.fire({
            icon: 'success',
            title: 'ลบแบบทดสอบเรียบร้อยแล้ว'
        });
    }
    renderQuizListView();
}

// ====================================================
// 2. Builder View (สร้าง & ปรับแต่งข้อสอบ)
// ====================================================

function renderBuilderView() {
    if (!currentQuiz) return;
    stopTimer();
    hideAllViews();
    const container = document.getElementById('view-builder-container');
    if (container) container.classList.remove('d-none');
    updateUrlQuery(currentQuiz.id, 'builder');

    // Bind settings
    document.getElementById('builder-quiz-title').value = currentQuiz.title || '';
    document.getElementById('builder-quiz-desc').value = currentQuiz.description || '';
    document.getElementById('setting-passing-score').value = currentQuiz.settings?.passingScore ?? 70;
    document.getElementById('setting-time-limit').value = currentQuiz.settings?.timeLimit ?? 15;
    document.getElementById('setting-cert-enabled').checked = currentQuiz.settings?.certEnabled ?? true;
    document.getElementById('setting-show-answers').checked = currentQuiz.settings?.showAnswers ?? true;

    // 🛡️ Anti-Cheat Lockdown Settings
    const lockdownEl = document.getElementById('setting-lockdown-enabled');
    if (lockdownEl) lockdownEl.checked = (currentQuiz.settings?.lockdownEnabled !== undefined) ? currentQuiz.settings.lockdownEnabled : true;
    const pinEl = document.getElementById('setting-teacher-pin');
    if (pinEl) pinEl.value = currentQuiz.settings?.teacherPin || '9999';

    // Question Pool setting (Default to true / enabled!)
    const totalQ = (currentQuiz.questions || []).length;
    const isPoolActive = (currentQuiz.settings?.poolEnabled !== undefined) ? currentQuiz.settings.poolEnabled : true;
    const poolCountVal = Number(currentQuiz.settings?.poolCount) > 0 ? currentQuiz.settings.poolCount : 20;

    const poolEnabledEl = document.getElementById('setting-pool-enabled');
    const poolCountEl = document.getElementById('setting-pool-count');
    if (poolEnabledEl) poolEnabledEl.checked = isPoolActive;
    if (poolCountEl) poolCountEl.value = poolCountVal;
    togglePoolCountInput();
    updatePoolTotalLabel();

    renderVariantsBadge();
    renderQuestionsBuilder();
}

function togglePoolCountInput() {
    const isEnabled = document.getElementById('setting-pool-enabled')?.checked;
    const container = document.getElementById('pool-count-container');
    if (container) {
        if (isEnabled) {
            container.classList.remove('d-none');
        } else {
            container.classList.add('d-none');
        }
    }
}

function updatePoolTotalLabel() {
    const label = document.getElementById('pool-total-label');
    if (label && currentQuiz) {
        label.textContent = (currentQuiz.questions || []).length;
    }
}

function renderQuestionsBuilder() {
    updatePoolTotalLabel();
    const listEl = document.getElementById('builder-questions-list');
    if (!listEl) return;
    listEl.innerHTML = '';

    (currentQuiz.questions || []).forEach((q, idx) => {
        const block = document.createElement('div');
        block.className = 'question-block';
        block.id = `q-block-${q.id}`;

        let optionsHtml = '';
        if (q.type === 'radio' || q.type === 'checkbox') {
            optionsHtml = `
                <div class="mt-3">
                    <label class="form-label text-subtle small fw-bold">ตัวเลือกและเฉลยข้อที่ถูกต้อง (ติ๊กเลือกข้อที่ถูก - สามารถใส่โค้ดหลายบรรทัดได้)</label>
                    <div id="options-container-${q.id}">
                        ${(q.options || []).map((opt, optIdx) => {
                            const isCorrect = q.type === 'checkbox'
                                ? (Array.isArray(q.correctAnswer) && q.correctAnswer.includes(opt))
                                : (q.correctAnswer === opt);
                            const lineCount = (opt || '').split('\n').length;
                            const rows = Math.min(Math.max(lineCount, 1), 6);

                            return `
                                <div class="choice-row d-flex align-items-start gap-2 ${isCorrect ? 'is-correct' : ''}">
                                    <input class="form-check-input mt-2" type="${q.type}" name="correct_${q.id}" 
                                        ${isCorrect ? 'checked' : ''} 
                                        onchange="setQuestionCorrectAnswerByIdx('${q.id}', ${optIdx}, this.checked)"
                                        title="ติ๊กให้ข้อนี้เป็นคำตอบที่ถูกต้อง">
                                    <div class="flex-grow-1">
                                        <textarea class="form-control form-control-cyber form-control-sm choice-textarea" rows="${rows}" 
                                            placeholder="ตัวเลือก ${optIdx + 1} (รองรับโค้ดและขึ้นบรรทัดใหม่)"
                                            oninput="updateOptionText('${q.id}', ${optIdx}, this.value)">${escapeHtml(opt)}</textarea>
                                    </div>
                                    <button class="btn btn-sm btn-link text-danger p-0 mt-1" onclick="removeOption('${q.id}', ${optIdx})" title="ลบตัวเลือก">
                                        <i class="bi bi-x-circle fs-5"></i>
                                    </button>
                                </div>
                            `;
                        }).join('')}
                    </div>
                    <button class="btn btn-sm btn-outline-quiz mt-2" onclick="addOption('${q.id}')">
                        <i class="bi bi-plus me-1"></i>เพิ่มตัวเลือก
                    </button>
                </div>
            `;
        } else if (q.type === 'text') {
            optionsHtml = `
                <div class="mt-3">
                    <label class="form-label text-subtle small fw-bold">คีย์เวิร์ดเฉลย / คำตอบที่ถูกต้อง (ไม่บังคับ)</label>
                    <textarea class="form-control form-control-cyber font-mono" rows="2" 
                        placeholder="ระบุคำตอบที่ถูกต้อง..."
                        oninput="q_setAnswer('${q.id}', this.value)">${escapeHtml(q.correctAnswer || '')}</textarea>
                </div>
            `;
        } else if (q.type === 'code') {
            const starterRows = Math.min(Math.max((q.codeStarter || '').split('\n').length + 1, 6), 16);
            optionsHtml = `
                <div class="mt-3 p-3 rounded-3" style="background: rgba(15, 23, 42, 0.75); border: 1px solid rgba(56, 189, 248, 0.3);">
                    <div class="d-flex justify-content-between align-items-center mb-2 flex-wrap gap-2">
                        <label class="form-label text-info small fw-bold m-0">
                            <i class="bi bi-file-earmark-code me-1"></i>โค้ดเริ่มต้นสำหรับนักเรียน (Python Starter Code)
                        </label>
                        <div class="d-flex gap-2">
                            <button type="button" class="btn btn-sm btn-outline-info" onclick="testRunBuilderPython('${q.id}')">
                                <i class="bi bi-play-circle me-1"></i>ทดสอบรันโค้ด
                            </button>
                        </div>
                    </div>
                    <textarea class="form-control form-control-cyber font-mono small choice-textarea" rows="${starterRows}" 
                        id="code-starter-${q.id}"
                        placeholder="# เขียนโค้ด Python เริ่มต้น หรือโจทย์ให้นักเรียนต่อยอด..."
                        oninput="updateQuestionCodeStarter('${q.id}', this.value)">${escapeHtml(q.codeStarter || '')}</textarea>

                    <div class="row g-2 mt-2">
                        <div class="col-12 col-md-6">
                            <label class="form-label text-subtle small fw-bold"><i class="bi bi-bullseye me-1"></i>คีย์เวิร์ดผลลัพธ์ที่คาดหวัง (Expected Output / Keyword)</label>
                            <input type="text" class="form-control form-control-cyber form-control-sm font-mono" 
                                value="${escapeHtml(q.expectedOutput || '')}" 
                                placeholder="เช่น เกรด 4 หรือ grade"
                                oninput="updateQuestionExpectedOutput('${q.id}', this.value)">
                        </div>
                        <div class="col-12 col-md-6">
                            <label class="form-label text-subtle small fw-bold"><i class="bi bi-lightbulb me-1"></i>แนวทางเฉลย / คำใบ้</label>
                            <input type="text" class="form-control form-control-cyber form-control-sm" 
                                value="${escapeHtml(q.correctAnswer || '')}" 
                                placeholder="เช่น ใช้ if score >= 80: print('เกรด 4')"
                                oninput="q_setAnswer('${q.id}', this.value)">
                        </div>
                    </div>

                    <!-- Test Output Console for Teacher -->
                    <div id="builder-terminal-${q.id}" class="python-terminal-box d-none mt-2">
                        <div class="python-terminal-header">
                            <span class="text-white small font-mono"><i class="bi bi-terminal me-1 text-info"></i>ผลการทดสอบรัน (Python Output)</span>
                            <button type="button" class="btn btn-sm btn-link text-subtle p-0 text-decoration-none" onclick="document.getElementById('builder-terminal-${q.id}').classList.add('d-none')">
                                <i class="bi bi-x-lg"></i>
                            </button>
                        </div>
                        <pre id="builder-output-${q.id}" class="python-terminal-output"></pre>
                    </div>
                </div>
            `;
        }

        const titleLineCount = (q.title || '').split('\n').length;
        const titleRows = Math.min(Math.max(titleLineCount, 2), 8);

        block.innerHTML = `
            <div class="d-flex justify-content-between align-items-start gap-2 mb-2 flex-wrap">
                <div class="d-flex align-items-start gap-2 flex-grow-1">
                    <span class="badge bg-quiz-accent text-white px-2 py-1 mt-1" style="background: #ec4899;">ข้อ ${idx + 1}</span>
                    <div class="flex-grow-1">
                        <textarea class="form-control form-control-cyber fw-bold font-mono" rows="${titleRows}" 
                            placeholder="พิมพ์คำถามข้อที่ ${idx + 1}... (กด Enter ขึ้นบรรทัดใหม่ และวางโค้ด Python ได้)"
                            oninput="updateQuestionTitle('${q.id}', this.value)">${escapeHtml(q.title || '')}</textarea>
                    </div>
                </div>
                <div class="d-flex align-items-center gap-2">
                    <div class="input-group input-group-sm" style="width: 130px;">
                        <span class="input-group-text bg-dark text-white border-secondary">คะแนน</span>
                        <input type="number" class="form-control form-control-cyber text-center" 
                            value="${q.points ?? 1}" min="1" max="100"
                            onchange="updateQuestionPoints('${q.id}', this.value)">
                    </div>
                    <button class="btn btn-sm btn-outline-danger" onclick="removeQuestion('${q.id}')" title="ลบข้อนี้">
                        <i class="bi bi-trash"></i>
                    </button>
                </div>
            </div>

            ${optionsHtml}

            <div class="mt-3 pt-2 border-top border-secondary">
                <label class="form-label text-subtle small"><i class="bi bi-info-circle me-1"></i>คำอธิบายเฉลยเหตุผล (แสดงให้นักเรียนดูหลังส่งข้อสอบ)</label>
                <input type="text" class="form-control form-control-cyber form-control-sm" 
                    value="${escapeHtml(q.explanation || '')}" 
                    placeholder="เช่น เรื่อง print(), เรื่อง while loop หรือ สูตรการคำนวณ..."
                    oninput="updateQuestionExplanation('${q.id}', this.value)">
            </div>
        `;

        listEl.appendChild(block);
    });
}

function addQuestion(type = 'radio') {
    if (!currentQuiz) return;
    if (!currentQuiz.questions) currentQuiz.questions = [];

    let options = ['ตัวเลือกที่ 1', 'ตัวเลือกที่ 2', 'ตัวเลือกที่ 3', 'ตัวเลือกที่ 4'];
    let correctAnswer = 'ตัวเลือกที่ 1';
    let codeStarter = '';
    let expectedOutput = '';
    let defaultTitle = `ข้อที่ ${currentQuiz.questions.length + 1}: พิมพ์คำถาม...`;
    let defaultPoints = 1;

    if (type === 'tf') {
        options = ['ถูก', 'ผิด'];
        correctAnswer = 'ถูก';
    } else if (type === 'code' || type === 'star') {
        type = 'code';
        options = [];
        correctAnswer = 'if score >= 80:\n    print("เกรด 4")';
        expectedOutput = 'เกรด';
        defaultTitle = `ข้อที่ ${currentQuiz.questions.length + 1}: 🐍 เขียนโปรแกรมคำนวณตัดเกรดจากคะแนนที่รับเข้ามา`;
        defaultPoints = 10;
        codeStarter = `# 🐍 โจทย์: จงเขียนโปรแกรมรับคะแนน (0-100) แล้วคำนวณเกรด\n# เงื่อนไข: >=80 ได้เกรด 4, >=70 ได้เกรด 3, >=60 ได้เกรด 2, >=50 ได้เกรด 1, <50 ได้เกรด 0\n\nscore = int(input("กรุณากรอกคะแนน (0-100): "))\n\n# เขียนโค้ดเงื่อนไข if-elif-else ต่อจากตรงนี้\nif score >= 80:\n    print("เกรด 4")\nelif score >= 70:\n    print("เกรด 3")\nelif score >= 60:\n    print("เกรด 2")\nelif score >= 50:\n    print("เกรด 1")\nelse:\n    print("เกรด 0")\n`;
    } else if (type === 'text') {
        options = [];
        correctAnswer = '';
    } else if (type === 'checkbox') {
        correctAnswer = ['ตัวเลือกที่ 1'];
    }

    const newQ = {
        id: generateId(),
        title: defaultTitle,
        type: type,
        points: defaultPoints,
        correctAnswer: correctAnswer,
        codeStarter: codeStarter,
        expectedOutput: expectedOutput,
        explanation: (type === 'code') ? 'ใช้คำสั่ง if-elif-else ตรวจสอบช่วงคะแนนตามเงื่อนไข' : '',
        options: options
    };

    currentQuiz.questions.push(newQ);
    renderQuestionsBuilder();
}

function updateQuestionCodeStarter(qId, code) {
    const q = currentQuiz?.questions?.find(x => x.id === qId);
    if (q) q.codeStarter = code;
}

function updateQuestionExpectedOutput(qId, output) {
    const q = currentQuiz?.questions?.find(x => x.id === qId);
    if (q) q.expectedOutput = output;
}

async function testRunBuilderPython(qId) {
    const q = currentQuiz?.questions?.find(x => x.id === qId);
    if (!q) return;
    const starterEl = document.getElementById(`code-starter-${qId}`);
    const code = starterEl ? starterEl.value : (q.codeStarter || '');

    const terminalBox = document.getElementById(`builder-terminal-${qId}`);
    const outputEl = document.getElementById(`builder-output-${qId}`);
    if (terminalBox) terminalBox.classList.remove('d-none');
    if (outputEl) {
        outputEl.textContent = '⏳ กำลังทดสอบรัน Python...\n';
    }

    await executePythonSkulpt(code, outputEl);
}

function removeQuestion(qId) {
    if (!currentQuiz || !currentQuiz.questions) return;
    currentQuiz.questions = currentQuiz.questions.filter(q => q.id !== qId);
    renderQuestionsBuilder();
}

function updateQuestionTitle(qId, title) {
    const q = currentQuiz.questions.find(x => x.id === qId);
    if (q) q.title = title;
}

function updateQuestionPoints(qId, pts) {
    const q = currentQuiz.questions.find(x => x.id === qId);
    if (q) q.points = Number(pts) || 1;
}

function updateQuestionExplanation(qId, text) {
    const q = currentQuiz.questions.find(x => x.id === qId);
    if (q) q.explanation = text;
}

function updateOptionText(qId, optIdx, text) {
    const q = currentQuiz.questions.find(x => x.id === qId);
    if (q && q.options) {
        const oldVal = q.options[optIdx];
        q.options[optIdx] = text;
        if (q.type === 'radio' && q.correctAnswer === oldVal) {
            q.correctAnswer = text;
        } else if (q.type === 'checkbox' && Array.isArray(q.correctAnswer)) {
            const pos = q.correctAnswer.indexOf(oldVal);
            if (pos !== -1) q.correctAnswer[pos] = text;
        }
    }
}

function addOption(qId) {
    const q = currentQuiz.questions.find(x => x.id === qId);
    if (q && q.options) {
        q.options.push(`ตัวเลือกที่ ${q.options.length + 1}`);
        renderQuestionsBuilder();
    }
}

function removeOption(qId, optIdx) {
    const q = currentQuiz.questions.find(x => x.id === qId);
    if (q && q.options && q.options.length > 1) {
        const removed = q.options.splice(optIdx, 1)[0];
        if (q.type === 'radio' && q.correctAnswer === removed) {
            q.correctAnswer = q.options[0] || '';
        } else if (q.type === 'checkbox' && Array.isArray(q.correctAnswer)) {
            q.correctAnswer = q.correctAnswer.filter(val => val !== removed);
        }
        renderQuestionsBuilder();
    }
}

function setQuestionCorrectAnswer(qId, optionVal, isChecked) {
    const q = currentQuiz.questions.find(x => x.id === qId);
    if (!q) return;

    if (q.type === 'radio') {
        q.correctAnswer = optionVal;
    } else if (q.type === 'checkbox') {
        if (!Array.isArray(q.correctAnswer)) q.correctAnswer = [];
        if (isChecked && !q.correctAnswer.includes(optionVal)) {
            q.correctAnswer.push(optionVal);
        } else if (!isChecked) {
            q.correctAnswer = q.correctAnswer.filter(val => val !== optionVal);
        }
    }
    renderQuestionsBuilder();
}

function setQuestionCorrectAnswerByIdx(qId, optIdx, isChecked) {
    const q = currentQuiz.questions.find(x => x.id === qId);
    if (!q || !q.options || optIdx >= q.options.length) return;
    const optionVal = q.options[optIdx];
    setQuestionCorrectAnswer(qId, optionVal, isChecked);
}

function q_setAnswer(qId, val) {
    const q = currentQuiz.questions.find(x => x.id === qId);
    if (q) q.correctAnswer = val;
}

async function saveCurrentQuiz(options = { redirect: true }) {
    if (!currentQuiz) return;

    currentQuiz.title = document.getElementById('builder-quiz-title').value.trim() || 'แบบทดสอบไม่มีชื่อ';
    currentQuiz.description = document.getElementById('builder-quiz-desc').value.trim() || '';
    const poolEnabled = document.getElementById('setting-pool-enabled')?.checked || false;
    const poolCount = Number(document.getElementById('setting-pool-count')?.value) || 20;

    const lockdownEnabled = document.getElementById('setting-lockdown-enabled')?.checked ?? true;
    const teacherPin = document.getElementById('setting-teacher-pin')?.value.trim() || '9999';

    currentQuiz.settings = {
        passingScore: Number(document.getElementById('setting-passing-score').value) || 70,
        timeLimit: Number(document.getElementById('setting-time-limit').value) || 0,
        certEnabled: document.getElementById('setting-cert-enabled').checked,
        showAnswers: document.getElementById('setting-show-answers').checked,
        poolEnabled: poolEnabled,
        poolCount: poolCount,
        lockdownEnabled: lockdownEnabled,
        teacherPin: teacherPin
    };
    currentQuiz.updatedAt = new Date().toISOString();

    saveLocalQuizzes(quizzesList);
    await syncQuizToSupabase(currentQuiz);

    const shouldRedirect = options ? options.redirect !== false : true;

    const swal = getCyberSwal();
    if (swal) {
        await swal.fire({
            icon: 'success',
            title: 'บันทึกสำเร็จ!',
            text: 'แบบทดสอบและคำถามทั้งหมดถูกบันทึกเรียบร้อยแล้ว',
            timer: 1500,
            showConfirmButton: false
        });
    } else {
        alert('บันทึกแบบทดสอบเรียบร้อยแล้ว!');
    }

    if (shouldRedirect) {
        renderQuizListView();
    }
}

function previewCurrentQuizAsStudent() {
    saveCurrentQuiz({ redirect: false });
    startQuizFromList(currentQuiz.id);
}

// 🎲 Custom Variants Anti-Cheating Generator
function renderVariantsBadge() {
    const badge = document.getElementById('variants-count-badge');
    const text = document.getElementById('variants-status-text');
    if (!badge || !text) return;

    const count = (currentQuiz?.variants || []).length;
    if (count > 0) {
        badge.className = 'badge bg-success text-white px-2 py-1';
        badge.innerHTML = `<i class="bi bi-shield-check me-1"></i>พร้อมใช้งาน ${count} ชุด`;
        text.textContent = `ระบบได้สลับลำดับข้อสอบและช้อยส์คำตอบเรียบร้อยแล้ว (${count} ชุด ไม่ซ้ำกัน)`;
    } else {
        badge.className = 'badge bg-warning text-dark px-2 py-1';
        badge.innerHTML = `<i class="bi bi-shield-lock-fill me-1"></i>ยังไม่มีชุดสลับข้อสอบ`;
        text.textContent = 'ยังไม่ได้สร้างชุดข้อสอบสลับช้อยส์ (กดปุ่มสุ่มสร้างชุดข้อสอบ)';
    }

    const lobbyLink = document.getElementById('btn-builder-lobby-link');
    if (lobbyLink && currentQuiz) {
        lobbyLink.href = `quiz_lobby.html?quizId=${currentQuiz.id}`;
    }
}

async function promptGenerateVariants() {
    if (!currentQuiz || !currentQuiz.questions || currentQuiz.questions.length === 0) {
        const swal = getCyberSwal();
        if (swal) {
            swal.fire({
                icon: 'warning',
                title: 'ยังไม่มีคำถาม',
                text: 'กรุณาสร้างคำถามในแบบทดสอบอย่างน้อย 1 ข้อก่อนสร้างชุดข้อสอบ',
                confirmButtonText: 'เข้าใจแล้ว'
            });
        }
        return;
    }

    const currentCount = (currentQuiz.variants || []).length || 20;

    const swal = getCyberSwal();
    if (swal) {
        const { value: selectedCount } = await swal.fire({
            title: '🎲 กำหนดจำนวนชุดข้อสอบ (Anti-Cheating)',
            html: `
                <div class="text-start mb-2">
                    <p class="text-subtle small mb-3">ระบุจำนวนชุดข้อสอบสลับคำถามและช้อยส์ที่ต้องการสร้าง (ระบบจะสลับลำดับโจทย์และสลับตัวเลือกไม่ซ้ำกันตามจำนวนชุดที่กำหนด):</p>
                    <div class="d-flex flex-wrap justify-content-center gap-2 mb-3">
                        <button type="button" class="btn btn-outline-info btn-sm px-3 fw-bold" onclick="document.getElementById('swal-variant-count-input').value = 5">5 ชุด</button>
                        <button type="button" class="btn btn-outline-info btn-sm px-3 fw-bold" onclick="document.getElementById('swal-variant-count-input').value = 10">10 ชุด</button>
                        <button type="button" class="btn btn-outline-info btn-sm px-3 fw-bold" onclick="document.getElementById('swal-variant-count-input').value = 20">20 ชุด</button>
                        <button type="button" class="btn btn-outline-info btn-sm px-3 fw-bold" onclick="document.getElementById('swal-variant-count-input').value = 30">30 ชุด</button>
                        <button type="button" class="btn btn-outline-info btn-sm px-3 fw-bold" onclick="document.getElementById('swal-variant-count-input').value = 50">50 ชุด</button>
                    </div>
                    <label class="form-label text-white-50 small fw-bold">ระบุจำนวนชุด (1 - 100 ชุด):</label>
                </div>
            `,
            input: 'number',
            inputValue: currentCount,
            inputAttributes: {
                id: 'swal-variant-count-input',
                min: 1,
                max: 100,
                step: 1,
                class: 'form-control form-control-cyber text-center fs-4 fw-bold'
            },
            showCancelButton: true,
            confirmButtonText: '⚡ สุ่มสร้างชุดข้อสอบทันที',
            cancelButtonText: 'ยกเลิก',
            inputValidator: (value) => {
                const num = parseInt(value, 10);
                if (!num || num < 1 || num > 100) {
                    return 'กรุณาระบุจำนวนชุดข้อสอบระหว่าง 1 ถึง 100 ชุด';
                }
            }
        });

        if (selectedCount) {
            generate20Variants(parseInt(selectedCount, 10));
        }
    } else {
        generate20Variants(20);
    }
}

function generate20Variants(targetCount = 20) {
    if (typeof targetCount !== 'number' || isNaN(targetCount)) {
        promptGenerateVariants();
        return;
    }

    if (!currentQuiz || !currentQuiz.questions || currentQuiz.questions.length === 0) {
        const swal = getCyberSwal();
        if (swal) {
            swal.fire({
                icon: 'warning',
                title: 'ยังไม่มีคำถาม',
                text: 'กรุณาสร้างคำถามในแบบทดสอบอย่างน้อย 1 ข้อก่อนสร้างชุดข้อสอบ',
                confirmButtonText: 'เข้าใจแล้ว'
            });
        }
        return;
    }

    const countToGenerate = Math.max(1, Math.min(100, targetCount));
    const baseQuestions = currentQuiz.questions;
    const variants = [];
    const totalQ = (baseQuestions || []).length;
    const isPool = (currentQuiz.settings?.poolEnabled === false) ? false : (totalQ > 20 || !!currentQuiz.settings?.poolEnabled);
    const poolCount = isPool 
        ? (Number(currentQuiz.settings?.poolCount) > 0 ? Math.min(Number(currentQuiz.settings.poolCount), totalQ) : Math.min(20, totalQ))
        : totalQ;

    for (let i = 1; i <= countToGenerate; i++) {
        const cloned = JSON.parse(JSON.stringify(baseQuestions));
        shuffleArray(cloned);
        const selected = cloned.slice(0, poolCount);

        selected.forEach((q, qIdx) => {
            const safeTitle = (q && q.title) ? String(q.title) : 'คำถามไม่มีชื่อ';
            q.title = safeTitle.replace(/^ข้อที่\s*\d+[:.]?\s*/, `ข้อที่ ${qIdx + 1}: `);
            if (Array.isArray(q.options) && q.options.length > 1) {
                shuffleArray(q.options);
            }
        });

        variants.push({
            variantIndex: i,
            variantName: `ชุดที่ ${i}`,
            questions: selected
        });
    }

    currentQuiz.variants = variants;
    saveLocalQuizzes(quizzesList);
    syncQuizToSupabase(currentQuiz);

    const swal = getCyberSwal();
    if (swal) {
        swal.fire({
            icon: 'success',
            title: `สร้าง ${countToGenerate} ชุดสำเร็จ! 🎉`,
            text: isPool 
                ? `ระบบได้สุ่มดึงคำถามคนละ ${poolCount} ข้อ จากคลังทั้งหมด ${baseQuestions.length} ข้อ พร้อมสลับช้อยส์ ${countToGenerate} ชุดเรียบร้อย` 
                : `ระบบได้สลับลำดับข้อและสลับตัวเลือกเป็น ${countToGenerate} ชุดเรียบร้อย พร้อมสำหรับแจกนักเรียน 1 คนต่อ 1 ชุดในห้องสอบสด`,
            timer: 2500,
            showConfirmButton: false
        });
    }

    renderVariantsBadge();
}

function shuffleArray(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
    }
}

function openLobbyForCurrentQuiz(e) {
    if (e) e.preventDefault();
    if (!currentQuiz) return;
    saveCurrentQuiz();
    window.location.href = `quiz_lobby.html?quizId=${currentQuiz.id}`;
}

// ====================================================
// 3. Taker View (หน้านักเรียนทำแบบทดสอบ)
// ====================================================

function startQuizFromList(quizId) {
    currentQuiz = quizzesList.find(q => q.id === quizId);
    if (!currentQuiz) return;

    window.activeQuizId = currentQuiz.id;
    studentAnswers = {};
    renderTakerView();
}

// 💾 Self-Take Session Persistence Helper
const TAKER_SESSION_KEY = 'gyver_taker_active_session';

function saveTakerSession(extraData = {}) {
    if (!currentQuiz || !currentStudent || !currentStudent.name) return;
    const session = {
        quizId: currentQuiz.id,
        currentStudent: currentStudent,
        activeExamQuestions: activeExamQuestions,
        studentAnswers: studentAnswers,
        takerExamEndTime: window.takerExamEndTimeTimestamp || null,
        activeView: getActiveTakerViewId(),
        lastQuizResult: lastQuizResult || null,
        updatedAt: Date.now(),
        ...extraData
    };
    try {
        localStorage.setItem(TAKER_SESSION_KEY, JSON.stringify(session));
    } catch (e) {}
}

function getActiveTakerViewId() {
    const activeExam = document.getElementById('taker-active-exam');
    const resultView = document.getElementById('view-result-container');

    if (activeExam && !activeExam.classList.contains('d-none')) return 'exam';
    if (resultView && !resultView.classList.contains('d-none')) return 'result';
    return 'gate';
}

function clearTakerSession() {
    try {
        localStorage.removeItem(TAKER_SESSION_KEY);
    } catch (e) {}
}

function restoreTakerSession() {
    try {
        const raw = localStorage.getItem(TAKER_SESSION_KEY);
        if (!raw) return;
        const session = JSON.parse(raw);

        if (!session || !session.quizId || !session.currentStudent?.name) return;
        if (currentQuiz && currentQuiz.id !== session.quizId) return;

        currentStudent = session.currentStudent;
        activeExamQuestions = session.activeExamQuestions || [];
        studentAnswers = session.studentAnswers || {};
        lastQuizResult = session.lastQuizResult || null;
        window.takerExamEndTimeTimestamp = session.takerExamEndTime || null;

        if (session.activeView === 'exam' && activeExamQuestions.length > 0) {
            document.getElementById('taker-gate-card')?.classList.add('d-none');
            document.getElementById('taker-active-exam')?.classList.remove('d-none');

            document.getElementById('active-exam-title').textContent = currentQuiz.title;
            document.getElementById('active-student-badge').textContent = `ผู้เข้าสอบ: ${currentStudent.name} ${currentStudent.room ? `(${currentStudent.room})` : ''}`;

            renderTakerQuestions();

            const timeLimitMin = currentQuiz.settings?.timeLimit || 0;
            const timerDisplay = document.getElementById('exam-timer-display');

            if (timeLimitMin > 0 && window.takerExamEndTimeTimestamp) {
                const diffSec = Math.max(0, Math.floor((window.takerExamEndTimeTimestamp - Date.now()) / 1000));
                if (diffSec <= 0) {
                    autoSubmitQuiz();
                    return;
                }
                remainingSeconds = diffSec;
                if (timerDisplay) timerDisplay.classList.remove('d-none');
                updateTimerDisplay();

                stopTimer();
                examTimerInterval = setInterval(() => {
                    remainingSeconds--;
                    updateTimerDisplay();

                    if (remainingSeconds <= 0) {
                        stopTimer();
                        autoSubmitQuiz();
                    }
                }, 1000);
            }
        }
    } catch (e) {
        console.warn('Failed to restore taker session:', e);
    }
}

function renderTakerView() {
    if (!currentQuiz) return;
    stopTimer();
    hideAllViews();
    const container = document.getElementById('view-taker-container');
    if (container) container.classList.remove('d-none');
    updateUrlQuery(currentQuiz.id, 'taker');

    // Reset student gate
    document.getElementById('taker-gate-card').classList.remove('d-none');
    document.getElementById('taker-active-exam').classList.add('d-none');

    document.getElementById('gate-quiz-title').textContent = currentQuiz.title || 'แบบทดสอบ';
    document.getElementById('gate-quiz-desc').textContent = currentQuiz.description || 'ไม่มีคำชี้แจง';
    
    const totalQ = (currentQuiz.questions || []).length;
    const isPool = (currentQuiz.settings?.poolEnabled === false) ? false : (totalQ > 20 || !!currentQuiz.settings?.poolEnabled);
    const displayCount = isPool 
        ? (Number(currentQuiz.settings?.poolCount) > 0 ? Math.min(Number(currentQuiz.settings.poolCount), totalQ) : Math.min(20, totalQ))
        : totalQ;

    document.getElementById('gate-total-questions').textContent = isPool 
        ? `${displayCount} ข้อ (สุ่มจาก ${totalQ} ข้อ)` 
        : `${displayCount} ข้อ`;

    document.getElementById('gate-total-time').textContent = currentQuiz.settings?.timeLimit ? `${currentQuiz.settings.timeLimit} นาที` : 'ไม่จำกัด';
    document.getElementById('gate-pass-score').textContent = `${currentQuiz.settings?.passingScore || 70}%`;

    restoreTakerSession();

    // 🏫 Auto-prefill student name and room from URL if provided (from Classroom)
    try {
        const takerParams = new URLSearchParams(window.location.search);
        const prefillName = takerParams.get('name') || takerParams.get('student_name');
        const prefillRoom = takerParams.get('room') || takerParams.get('student_room');
        const nameEl = document.getElementById('taker-student-name');
        const roomEl = document.getElementById('taker-student-room');
        if (prefillName && nameEl && !nameEl.value) nameEl.value = prefillName;
        if (prefillRoom && roomEl && !roomEl.value) roomEl.value = prefillRoom;
    } catch (_) {}
}

function startTakingQuiz() {
    const nameInput = document.getElementById('taker-student-name');
    const roomInput = document.getElementById('taker-student-room');

    const name = nameInput ? nameInput.value.trim() : '';
    const room = roomInput ? roomInput.value.trim() : '';

    if (!name) {
        const swal = getCyberSwal();
        if (swal) {
            swal.fire({
                icon: 'warning',
                title: 'ข้อมูลไม่ครบถ้วน',
                text: 'กรุณาระบุชื่อผู้เข้าสอบก่อนเริ่มทำข้อสอบ',
                confirmButtonText: 'รับทราบ'
            });
        } else {
            alert('กรุณาระบุชื่อผู้เข้าสอบก่อนเริ่มทำข้อสอบ');
        }
        return;
    }

    currentStudent = {
        name: name,
        room: room,
        startTime: new Date()
    };

    document.getElementById('taker-gate-card').classList.add('d-none');
    document.getElementById('taker-active-exam').classList.remove('d-none');

    document.getElementById('active-exam-title').textContent = currentQuiz.title;
    document.getElementById('active-student-badge').textContent = `ผู้เข้าสอบ: ${name} ${room ? `(${room})` : ''}`;

    // 🛡️ Activate Anti-Cheat Lockdown Shield
    if (currentQuiz.settings?.lockdownEnabled !== false) {
        startExamLockdown(currentQuiz.settings?.teacherPin || '9999');
    }

    // Prepare Active Exam Questions (Random subset if Question Pool enabled)
    const totalQ = (currentQuiz.questions || []).length;
    const isPool = (currentQuiz.settings?.poolEnabled === false) ? false : (totalQ > 20 || !!currentQuiz.settings?.poolEnabled);
    const poolCount = isPool 
        ? (Number(currentQuiz.settings?.poolCount) > 0 ? Math.min(Number(currentQuiz.settings.poolCount), totalQ) : Math.min(20, totalQ))
        : totalQ;

    const allQ = JSON.parse(JSON.stringify(currentQuiz.questions || []));

    if (isPool && poolCount < allQ.length) {
        shuffleArray(allQ);
        activeExamQuestions = allQ.slice(0, poolCount);
        activeExamQuestions.forEach((q, idx) => {
            q.title = q.title.replace(/^ข้อที่\s*\d+[:.]?\s*/, `ข้อที่ ${idx + 1}: `);
            if (Array.isArray(q.options) && q.options.length > 1) {
                shuffleArray(q.options);
            }
        });
    } else {
        activeExamQuestions = allQ;
    }

    renderTakerQuestions();

    // Start Timer if enabled
    const timeLimitMin = currentQuiz.settings?.timeLimit || 0;
    const timerDisplay = document.getElementById('exam-timer-display');

    if (timeLimitMin > 0) {
        if (!window.takerExamEndTimeTimestamp) {
            remainingSeconds = timeLimitMin * 60;
            window.takerExamEndTimeTimestamp = Date.now() + (remainingSeconds * 1000);
        } else {
            remainingSeconds = Math.max(0, Math.floor((window.takerExamEndTimeTimestamp - Date.now()) / 1000));
        }

        saveTakerSession({ activeView: 'exam' });
        if (timerDisplay) timerDisplay.classList.remove('d-none');
        updateTimerDisplay();

        stopTimer();
        examTimerInterval = setInterval(() => {
            remainingSeconds--;
            updateTimerDisplay();

            if (remainingSeconds <= 0) {
                stopTimer();
                const swal = getCyberSwal();
                if (swal) {
                    swal.fire({
                        icon: 'info',
                        title: '⏰ หมดเวลาทำข้อสอบ!',
                        text: 'ระบบกำลังตรวจคำตอบและประมวลผลคะแนนของคุณอัตโนมัติ...',
                        timer: 2500,
                        showConfirmButton: false
                    }).then(() => {
                        autoSubmitQuiz();
                    });
                } else {
                    alert('หมดเวลาทำข้อสอบแล้ว! ระบบจะทำการตรวจและส่งคำตอบของคุณโดยอัตโนมัติ');
                    autoSubmitQuiz();
                }
            }
        }, 1000);
    } else {
        saveTakerSession({ activeView: 'exam' });
        if (timerDisplay) timerDisplay.classList.add('d-none');
    }
}

function updateTimerDisplay() {
    const timerEl = document.getElementById('timer-text');
    if (!timerEl) return;
    const mins = Math.max(0, Math.floor(remainingSeconds / 60));
    const secs = Math.max(0, remainingSeconds % 60);
    timerEl.textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function stopTimer() {
    if (examTimerInterval) {
        clearInterval(examTimerInterval);
        examTimerInterval = null;
    }
}

function renderTakerQuestions() {
    const listEl = document.getElementById('taker-questions-list');
    if (!listEl) return;
    listEl.innerHTML = '';

    const questionsToRender = (activeExamQuestions && activeExamQuestions.length > 0) ? activeExamQuestions : (currentQuiz.questions || []);

    questionsToRender.forEach((q, idx) => {
        const card = document.createElement('div');
        card.className = 'cyber-card mb-4 border-quiz';
        card.id = `exam-q-${q.id}`;

        const isMultiline = (q.options || []).some(opt => (opt || '').includes('\n') || (opt || '').length > 35);
        const colClass = isMultiline ? 'col-12' : 'col-12 col-md-6';
        const currentAns = studentAnswers[q.id];

        let choicesHtml = '';
        if (q.type === 'radio') {
            choicesHtml = `
                <div class="row g-2 mt-2">
                    ${(q.options || []).map((opt, oIdx) => {
                        const isSelected = (currentAns === opt);
                        return `
                        <div class="${colClass}">
                            <div class="quiz-choice-card ${isSelected ? 'selected' : ''}" onclick="selectRadioChoiceByIdx('${q.id}', ${oIdx}, this)">
                                <div class="d-flex align-items-start gap-2">
                                    <span class="badge bg-dark border border-secondary text-white mt-1">${String.fromCharCode(65 + oIdx)}</span>
                                    <div class="quiz-choice-text text-white flex-grow-1">${escapeHtml(opt)}</div>
                                </div>
                            </div>
                        </div>
                    `;}).join('')}
                </div>
            `;
        } else if (q.type === 'checkbox') {
            choicesHtml = `
                <div class="row g-2 mt-2">
                    ${(q.options || []).map((opt, oIdx) => {
                        const isSelected = Array.isArray(currentAns) && currentAns.includes(opt);
                        return `
                        <div class="${colClass}">
                            <div class="quiz-choice-card ${isSelected ? 'selected' : ''}" onclick="toggleCheckboxChoiceByIdx('${q.id}', ${oIdx}, this)">
                                <div class="d-flex align-items-start gap-2">
                                    <span class="badge bg-dark border border-secondary text-white mt-1">${oIdx + 1}</span>
                                    <div class="quiz-choice-text text-white flex-grow-1">${escapeHtml(opt)}</div>
                                </div>
                            </div>
                        </div>
                    `;}).join('')}
                </div>
            `;
        } else if (q.type === 'text') {
            choicesHtml = `
                <div class="mt-3">
                    <textarea class="form-control form-control-cyber font-mono" rows="2" 
                        placeholder="พิมพ์คำตอบของคุณที่นี่..."
                        oninput="studentAnswers['${q.id}'] = this.value; saveTakerSession();">${escapeHtml(currentAns || '')}</textarea>
                </div>
            `;
        } else if (q.type === 'code') {
            const initialCode = currentAns || q.codeStarter || `# 🐍 เขียนโค้ด Python ที่นี่\n`;
            choicesHtml = `
                <div class="mt-3">
                    <div class="code-editor-box">
                        <div class="code-editor-header">
                            <span class="text-white small font-mono fw-bold">
                                <i class="bi bi-code-slash text-info me-1"></i>Python 3 Code Editor
                            </span>
                            <div class="d-flex gap-2">
                                <button type="button" class="btn btn-sm btn-outline-warning py-0 px-2" onclick="resetTakerCode('${q.id}')">
                                    <i class="bi bi-arrow-counterclockwise me-1"></i>รีเซ็ต
                                </button>
                                <button type="button" class="btn btn-sm btn-success py-0 px-3 fw-bold" onclick="runTakerPython('${q.id}')">
                                    <i class="bi bi-play-fill me-1"></i>รันโค้ด
                                </button>
                            </div>
                        </div>
                        <textarea id="taker-editor-${q.id}">${escapeHtml(initialCode)}</textarea>
                    </div>

                    <div class="python-terminal-box">
                        <div class="python-terminal-header">
                            <div class="d-flex align-items-center gap-2">
                                <div class="terminal-dots">
                                    <span class="terminal-dot dot-red"></span>
                                    <span class="terminal-dot dot-yellow"></span>
                                    <span class="terminal-dot dot-green"></span>
                                </div>
                                <span class="text-white small font-mono ms-2">Terminal Console</span>
                            </div>
                            <button type="button" class="btn btn-sm btn-link text-subtle p-0 text-decoration-none" onclick="clearTakerOutput('${q.id}')">
                                <i class="bi bi-trash3 me-1"></i>ล้างหน้าจอ
                            </button>
                        </div>
                        <pre id="taker-output-${q.id}" class="python-terminal-output">กดปุ่ม "รันโค้ด" ด้านบนเพื่อดูผลลัพธ์การทำงานของโปรแกรม...</pre>
                    </div>
                </div>
            `;
        }

        card.innerHTML = `
            <div class="d-flex justify-content-between align-items-start mb-2">
                <div class="fw-bold text-white mb-1 flex-grow-1"><span class="text-quiz me-2">ข้อ ${idx + 1}.</span>${formatQuizTitleHtml(q.title)}</div>
                <span class="badge bg-secondary text-white ms-2">${q.points ?? 1} คะแนน</span>
            </div>
            ${choicesHtml}
        `;

        listEl.appendChild(card);
    });

    // Initialize CodeMirror for Code questions
    setTimeout(() => {
        questionsToRender.forEach(q => {
            if (q.type === 'code') {
                const ta = document.getElementById(`taker-editor-${q.id}`);
                if (ta && typeof CodeMirror !== 'undefined' && !codeMirrorInstances[q.id]) {
                    const editor = CodeMirror.fromTextArea(ta, {
                        mode: 'python',
                        theme: 'dracula',
                        lineNumbers: true,
                        indentUnit: 4,
                        tabSize: 4,
                        lineWrapping: true
                    });
                    editor.on('change', () => {
                        studentAnswers[q.id] = editor.getValue();
                        saveTakerSession();
                    });
                    editor.on('paste', (cm, e) => {
                        const isLockdown = (currentQuiz.settings?.lockdownEnabled !== false);
                        if (isLockdown) {
                            e.preventDefault();
                            if (typeof Swal !== 'undefined') {
                                Swal.fire({
                                    icon: 'warning',
                                    title: 'ห้ามวางโค้ดจากภายนอก! ⚠️',
                                    text: 'ระบบไม่อนุญาตให้วางโค้ด เพื่อป้องกันการทุจริตและการใช้ AI กรุณาพิมพ์โค้ดด้วยตนเอง',
                                    toast: true,
                                    position: 'top-end',
                                    timer: 3500,
                                    showConfirmButton: false,
                                    background: '#1e1b4b',
                                    color: '#fff'
                                });
                            }
                        }
                    });
                    codeMirrorInstances[q.id] = editor;
                }
            }
        });
    }, 50);
}

function selectRadioChoiceByIdx(qId, oIdx, el) {
    const questionsToRender = (activeExamQuestions && activeExamQuestions.length > 0) ? activeExamQuestions : (currentQuiz?.questions || []);
    const q = questionsToRender.find(x => x.id === qId);
    if (!q || !q.options || oIdx >= q.options.length) return;
    selectRadioChoice(qId, q.options[oIdx], el);
}

function toggleCheckboxChoiceByIdx(qId, oIdx, el) {
    const questionsToRender = (activeExamQuestions && activeExamQuestions.length > 0) ? activeExamQuestions : (currentQuiz?.questions || []);
    const q = questionsToRender.find(x => x.id === qId);
    if (!q || !q.options || oIdx >= q.options.length) return;
    toggleCheckboxChoice(qId, q.options[oIdx], el);
}

function selectRadioChoice(qId, val, el) {
    studentAnswers[qId] = val;
    const parentCard = document.getElementById(`exam-q-${qId}`);
    if (parentCard) {
        parentCard.querySelectorAll('.quiz-choice-card').forEach(c => c.classList.remove('selected'));
        el.classList.add('selected');
    }
    saveTakerSession();
}

function toggleCheckboxChoice(qId, val, el) {
    if (!Array.isArray(studentAnswers[qId])) {
        studentAnswers[qId] = [];
    }
    const idx = studentAnswers[qId].indexOf(val);
    if (idx === -1) {
        studentAnswers[qId].push(val);
        el.classList.add('selected');
    } else {
        studentAnswers[qId].splice(idx, 1);
        el.classList.remove('selected');
    }
    saveTakerSession();
}

async function confirmSubmitQuiz() {
    const swal = getCyberSwal();
    if (swal) {
        const result = await swal.fire({
            title: 'ยืนยันการส่งข้อสอบ?',
            text: 'คุณตรวจสอบคำตอบครบถ้วนแล้ว และพร้อมตรวจผลคะแนนหรือไม่?',
            icon: 'question',
            showCancelButton: true,
            confirmButtonText: '<i class="bi bi-send-fill me-1"></i> ส่งข้อสอบเลย',
            cancelButtonText: 'กลับไปตรวจทาน',
            customClass: {
                popup: 'cyber-swal-popup border-quiz',
                confirmButton: 'btn btn-quiz-glow px-4 py-2 fw-bold me-2',
                cancelButton: 'btn btn-outline-secondary px-4 py-2 text-white'
            }
        });
        if (result.isConfirmed) {
            autoSubmitQuiz();
        }
    } else {
        if (confirm('คุณต้องการส่งข้อสอบและตรวจผลคะแนนหรือไม่?')) {
            autoSubmitQuiz();
        }
    }
}

let isQuizSubmitting = false;

async function autoSubmitQuiz() {
    if (isQuizSubmitting) return;
    isQuizSubmitting = true;

    stopTimer();
    stopExamLockdown();

    // 🔒 ล็อกปุ่มและอินพุตทั้งหมดในหน้าข้อสอบทันที
    document.querySelectorAll('#view-taker-container input, #view-taker-container textarea, #view-taker-container button, #view-taker-container select').forEach(el => {
        el.disabled = true;
    });

    try {
        clearTakerSession();
    } catch (e) {}

    let totalPoints = 0;
    let earnedPoints = 0;
    const questionResults = [];

    const questionsToGrade = (activeExamQuestions && activeExamQuestions.length > 0) ? activeExamQuestions : (currentQuiz.questions || []);

    for (const q of questionsToGrade) {
        const qPts = (q.points !== undefined && !isNaN(Number(q.points))) ? Number(q.points) : 1;
        totalPoints += qPts;

        const given = studentAnswers[q.id];
        let isCorrect = false;

        if (q.type === 'radio') {
            isCorrect = (given === q.correctAnswer);
        } else if (q.type === 'checkbox') {
            const correctArr = Array.isArray(q.correctAnswer) ? q.correctAnswer : [];
            const givenArr = Array.isArray(given) ? given : [];
            isCorrect = (correctArr.length === givenArr.length && correctArr.every(v => givenArr.includes(v)));
        } else if (q.type === 'text') {
            if (window.GyverQuizEvaluator) {
                const evalRes = await window.GyverQuizEvaluator.evaluateTextAnswer(given, q.correctAnswer, {
                    questionTitle: q.title,
                    minSimilarity: 0.70,
                    useAI: true
                });
                isCorrect = evalRes.isCorrect;
                if (evalRes.isCorrect && evalRes.reason) {
                    q.dynamicExplanation = q.explanation ? `${q.explanation} (${evalRes.reason})` : `${evalRes.reason}`;
                }
            } else {
                isCorrect = (given && q.correctAnswer && given.trim().toLowerCase() === q.correctAnswer.trim().toLowerCase());
            }
        } else if (q.type === 'code') {
            const studentCode = given || '';
            let codePassed = false;
            if (studentCode.trim().length > 10) {
                if (q.expectedOutput) {
                    codePassed = studentCode.toLowerCase().includes(q.expectedOutput.toLowerCase().trim());
                } else {
                    codePassed = true;
                }
            }
            isCorrect = codePassed;
        }

        const ptsEarned = isCorrect ? qPts : 0;
        earnedPoints += ptsEarned;

        questionResults.push({
            questionId: q.id,
            title: q.title,
            type: q.type,
            points: qPts,
            ptsEarned: ptsEarned,
            givenAnswer: given,
            correctAnswer: q.correctAnswer,
            explanation: q.dynamicExplanation || q.explanation,
            isCorrect: isCorrect
        });
    }

    const percent = totalPoints > 0 ? Math.round((earnedPoints / totalPoints) * 100) : 0;
    const passTarget = currentQuiz.settings?.passingScore ?? 70;
    const isPassed = percent >= passTarget;

    const resultRecord = {
        id: generateId(),
        quizId: currentQuiz.id,
        quizTitle: currentQuiz.title,
        studentName: currentStudent.name,
        studentRoom: currentStudent.room,
        earnedPoints: earnedPoints,
        totalPoints: totalPoints,
        percent: percent,
        isPassed: isPassed,
        submittedAt: new Date().toISOString(),
        questionResults: questionResults
    };

    lastExamResult = resultRecord;

    // Save response
    const existing = getLocalQuizResponses(currentQuiz.id);
    existing.unshift(resultRecord);
    saveLocalQuizResponses(currentQuiz.id, existing);

    // Sync response to Supabase if supported
    syncQuizResponseToSupabase(resultRecord);

    renderResultView();
}

async function syncQuizResponseToSupabase(record) {
    if (!window.supabaseClient || !isSupabaseTableAvailable) return;
    try {
        await window.supabaseClient.from('gyver_quiz_responses').insert({
            quiz_id: record.quizId,
            student_name: record.studentName,
            student_room: record.studentRoom,
            score: record.earnedPoints,
            total: record.totalPoints,
            percentage: record.percent,
            is_passed: record.isPassed,
            answers: record.questionResults
        });
    } catch (e) {
        console.warn('Quiz response sync skipped', e);
    }

    // 🏫 บันทึกผลสอบเข้าห้องเรียนอัตโนมัติทันทีหากเข้าสอบผ่าน Classroom
    try {
        const urlParams = new URLSearchParams(window.location.search);
        const classId = urlParams.get('class_id');
        const assignId = urlParams.get('assign_id');
        const studentId = urlParams.get('student_id');

        if (classId && assignId && window.supabaseClient) {
            const { data: cData } = await window.supabaseClient
                .from('classrooms')
                .select('id, assignments')
                .eq('id', classId)
                .single();

            if (cData && Array.isArray(cData.assignments)) {
                const targetAssign = cData.assignments.find(a => a.id === assignId);
                if (targetAssign) {
                    if (!targetAssign.submissions) targetAssign.submissions = {};
                    const sKey = studentId || record.studentName;
                    const maxPts = Number(targetAssign.points) || 10;
                    const scaled = record.totalPoints > 0 
                        ? Math.round((record.earnedPoints / record.totalPoints) * maxPts * 10) / 10
                        : record.earnedPoints;

                    targetAssign.submissions[sKey] = {
                        score: scaled,
                        raw_score: record.earnedPoints,
                        raw_total: record.totalPoints,
                        percentage: record.percent,
                        is_passed: record.isPassed,
                        submitted_at: record.submittedAt,
                        note: `ทำแบบทดสอบ Gyver Quiz ได้ ${record.earnedPoints}/${record.totalPoints} คะแนน (${record.percent}%)`
                    };

                    await window.supabaseClient
                        .from('classrooms')
                        .update({ assignments: cData.assignments })
                        .eq('id', classId);

                    localStorage.setItem(`gyver_assignments_${classId}`, JSON.stringify(cData.assignments));
                }
            }
        }
    } catch (err) {
        console.warn("Classroom direct quiz sync error:", err);
    }
}

// ====================================================
// 4. Result & Review View (ผลคะแนน & เฉลย)
// ====================================================

function renderResultView() {
    if (!lastExamResult) return;
    stopTimer();
    hideAllViews();
    const container = document.getElementById('view-result-container');
    if (container) container.classList.remove('d-none');
    updateUrlQuery(currentQuiz.id, 'result');

    const iconEl = document.getElementById('result-status-icon');
    const titleEl = document.getElementById('result-status-title');
    const nameEl = document.getElementById('result-student-name');
    const scoreTextEl = document.getElementById('result-score-text');
    const scoreTotalEl = document.getElementById('result-score-total');
    const percentEl = document.getElementById('result-percent');
    const targetEl = document.getElementById('result-target');
    const badgeEl = document.getElementById('result-status-badge');
    const btnCert = document.getElementById('btn-show-cert');

    nameEl.textContent = `${lastExamResult.studentName} ${lastExamResult.studentRoom ? `(${lastExamResult.studentRoom})` : ''}`;
    scoreTextEl.textContent = lastExamResult.earnedPoints;
    scoreTotalEl.textContent = `/ ${lastExamResult.totalPoints} คะแนน`;
    percentEl.textContent = `${lastExamResult.percent}%`;
    targetEl.textContent = `${currentQuiz.settings?.passingScore || 70}%`;

    if (lastExamResult.isPassed) {
        iconEl.innerHTML = '<i class="bi bi-patch-check-fill text-success" style="font-size: 4rem;"></i>';
        titleEl.textContent = 'ยินดีด้วย! คุณผ่านเกณฑ์การทดสอบ 🎉';
        titleEl.className = 'fw-bold mb-2 text-success';
        badgeEl.className = 'fs-5 fw-bold text-success';
        badgeEl.textContent = 'ผ่านเกณฑ์ ✅';

        if (currentQuiz.settings?.certEnabled) {
            btnCert.classList.remove('d-none');
        } else {
            btnCert.classList.add('d-none');
        }
    } else {
        iconEl.innerHTML = '<i class="bi bi-x-circle-fill text-danger" style="font-size: 4rem;"></i>';
        titleEl.textContent = 'เสียใจด้วย ยังไม่ผ่านเกณฑ์ ⚠️';
        titleEl.className = 'fw-bold mb-2 text-danger';
        badgeEl.className = 'fs-5 fw-bold text-danger';
        badgeEl.textContent = 'ไม่ผ่าน ❌';
        btnCert.classList.add('d-none');
    }

    // Answer Review
    const reviewSection = document.getElementById('result-review-section');
    const reviewList = document.getElementById('result-review-list');

    if (currentQuiz.settings?.showAnswers) {
        reviewSection.classList.remove('d-none');
        reviewList.innerHTML = (lastExamResult.questionResults || []).map((r, idx) => `
            <div class="question-block border-${r.isCorrect ? 'success' : 'danger'} mb-3">
                <div class="d-flex justify-content-between align-items-start mb-2">
                    <div class="fw-bold text-white mb-1 flex-grow-1"><span class="text-quiz me-2">ข้อ ${idx + 1}.</span>${formatQuizTitleHtml(r.title)}</div>
                    <span class="badge bg-${r.isCorrect ? 'success' : 'danger'} ms-2">
                        ${r.isCorrect ? `+${r.points} คะแนน` : '0 คะแนน'}
                    </span>
                </div>
                <div class="small mb-1">
                    <span class="text-subtle">คำตอบของคุณ: </span>
                    <div class="fw-bold quiz-choice-text ${r.isCorrect ? 'text-success' : 'text-danger'} mt-1">
                        ${escapeHtml(Array.isArray(r.givenAnswer) ? r.givenAnswer.join(', ') : (r.givenAnswer || '(ไม่ได้ตอบ)'))}
                    </div>
                </div>
                ${!r.isCorrect ? `
                    <div class="small mb-1 mt-2">
                        <span class="text-subtle">เฉลยที่ถูกต้อง: </span>
                        <div class="fw-bold quiz-choice-text text-success mt-1">
                            ${escapeHtml(Array.isArray(r.correctAnswer) ? r.correctAnswer.join(', ') : r.correctAnswer)}
                        </div>
                    </div>
                ` : ''}
                ${r.explanation ? `
                    <div class="small text-info mt-2 pt-2 border-top border-secondary">
                        <i class="bi bi-info-circle me-1"></i>${escapeHtml(r.explanation)}
                    </div>
                ` : ''}
            </div>
        `).join('');
    } else {
        reviewSection.classList.add('d-none');
    }
}

// ====================================================
// 5. Digital Certificate Generator (Canvas)
// ====================================================

function openCertificateModal() {
    if (!lastExamResult) return;
    const canvas = document.getElementById('cert-preview-canvas');
    if (!canvas) return;

    drawCertificate(canvas, {
        studentName: lastExamResult.studentName,
        quizTitle: lastExamResult.quizTitle,
        percent: lastExamResult.percent,
        date: new Date(lastExamResult.submittedAt).toLocaleDateString('th-TH', {
            year: 'numeric', month: 'long', day: 'numeric'
        }),
        code: `GYV-${lastExamResult.id.toUpperCase()}`
    });

    const modal = new bootstrap.Modal(document.getElementById('certModal'));
    modal.show();
}

function drawCertificate(canvas, data) {
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;

    // Background Cyber Midnight
    const bgGrad = ctx.createLinearGradient(0, 0, w, h);
    bgGrad.addColorStop(0, '#0a0d14');
    bgGrad.addColorStop(1, '#1e112a');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    // Decorative Borders
    ctx.strokeStyle = '#ec4899';
    ctx.lineWidth = 6;
    ctx.strokeRect(20, 20, w - 40, h - 40);

    ctx.strokeStyle = '#f472b6';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(30, 30, w - 60, h - 60);

    // Corner Accents
    ctx.fillStyle = '#ec4899';
    ctx.fillRect(16, 16, 20, 20);
    ctx.fillRect(w - 36, 16, 20, 20);
    ctx.fillRect(16, h - 36, 20, 20);
    ctx.fillRect(w - 36, h - 36, 20, 20);

    // Header Title
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ec4899';
    ctx.font = 'bold 22px Kanit, sans-serif';
    ctx.fillText('S-GYVER SMART EDUCATION PLATFORM', w / 2, 85);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 40px Kanit, sans-serif';
    ctx.fillText('เกียรติบัตรฉบับนี้ให้ไว้เพื่อแสดงว่า', w / 2, 145);

    // Student Name
    ctx.fillStyle = '#f472b6';
    ctx.font = 'bold 44px Kanit, sans-serif';
    ctx.fillText(data.studentName, w / 2, 230);

    // Underline
    ctx.strokeStyle = 'rgba(236, 72, 153, 0.5)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(w / 2 - 250, 245);
    ctx.lineTo(w / 2 + 250, 245);
    ctx.stroke();

    // Body Text
    ctx.fillStyle = '#e2e8f0';
    ctx.font = '24px Kanit, sans-serif';
    ctx.fillText('ได้ผ่านการทดสอบวัดผลและประเมินความรู้ ในวิชา/หัวข้อ', w / 2, 310);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 28px Kanit, sans-serif';
    ctx.fillText(`"${data.quizTitle}"`, w / 2, 360);

    ctx.fillStyle = '#cbd5e1';
    ctx.font = '20px Kanit, sans-serif';
    ctx.fillText(`ผลคะแนนการทดสอบ: ${data.percent}%  |  ให้ไว้ ณ วันที่ ${data.date}`, w / 2, 420);

    // Signatures & Gold Stamp
    ctx.fillStyle = '#94a3b8';
    ctx.font = '14px "Fira Code", monospace';
    ctx.fillText(`VERIFICATION CODE: ${data.code}`, w / 2, 570);

    // Signature Line
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(w / 2 - 120, 515);
    ctx.lineTo(w / 2 + 120, 515);
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = '18px Kanit, sans-serif';
    ctx.fillText('คณะกรรมการวัดและประเมินผล Gyver Assessment', w / 2, 540);
}

function downloadCertificateImage() {
    const canvas = document.getElementById('cert-preview-canvas');
    if (!canvas) return;
    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = `Certificate_${lastExamResult?.studentName || 'GyverQuiz'}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
}

async function viewQuizAnalytics(quizId) {
    currentQuiz = quizzesList.find(q => q.id === quizId);
    if (!currentQuiz) return;
    window.activeQuizId = currentQuiz.id;

    if (window.supabaseClient && isSupabaseTableAvailable) {
        try {
            const { data, error } = await window.supabaseClient
                .from('gyver_quiz_responses')
                .select('*')
                .eq('quiz_id', quizId)
                .order('created_at', { ascending: false });

            if (!error && data && data.length > 0) {
                const mapped = data.map(item => ({
                    id: String(item.id),
                    quizId: item.quiz_id,
                    studentName: item.student_name,
                    studentRoom: item.student_room,
                    earnedPoints: item.score,
                    totalPoints: item.total,
                    percent: item.percentage,
                    isPassed: item.is_passed,
                    submittedAt: item.created_at,
                    questionResults: item.answers
                }));
                saveLocalQuizResponses(quizId, mapped);
            }
        } catch (e) {
            console.warn('Could not fetch responses from Supabase', e);
        }
    }

    renderAnalyticsView();
}

function renderAnalyticsView() {
    if (!currentQuiz) return;
    stopTimer();
    hideAllViews();
    const container = document.getElementById('view-analytics-container');
    if (container) container.classList.remove('d-none');
    updateUrlQuery(currentQuiz.id, 'analytics');

    document.getElementById('analytics-quiz-title').textContent = currentQuiz.title;
    document.getElementById('analytics-quiz-desc').textContent = currentQuiz.description || '';

    const responses = getLocalQuizResponses(currentQuiz.id);
    const totalTakers = responses.length;

    let totalPercent = 0;
    let highScore = 0;
    let passCount = 0;

    responses.forEach(r => {
        totalPercent += (r.percent || 0);
        if (r.percent > highScore) highScore = r.percent;
        if (r.isPassed) passCount++;
    });

    const avgPercent = totalTakers > 0 ? Math.round(totalPercent / totalTakers) : 0;
    const passRate = totalTakers > 0 ? Math.round((passCount / totalTakers) * 100) : 0;

    document.getElementById('stat-total-takers').textContent = totalTakers;
    document.getElementById('stat-avg-score').textContent = `${avgPercent}%`;
    document.getElementById('stat-high-score').textContent = `${highScore}%`;
    document.getElementById('stat-pass-rate').textContent = `${passRate}%`;

    // Leaderboard Table (Sorted by score desc, then time)
    const sorted = [...responses].sort((a, b) => b.percent - a.percent);
    const tbody = document.getElementById('analytics-leaderboard-tbody');
    if (!tbody) return;
    tbody.innerHTML = '';

    if (sorted.length === 0) {
        tbody.innerHTML = `<tr><td colspan="7" class="text-center py-4 text-subtle">ยังไม่มีประวัติการส่งข้อสอบ</td></tr>`;
        return;
    }

    sorted.forEach((r, idx) => {
        const medal = idx === 0 ? '🥇' : (idx === 1 ? '🥈' : (idx === 2 ? '🥉' : `#${idx + 1}`));
        const dateStr = new Date(r.submittedAt).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });

        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td class="fw-bold fs-5">${medal}</td>
            <td class="fw-bold text-white">${escapeHtml(r.studentName)}</td>
            <td class="text-subtle">${escapeHtml(r.studentRoom || '-')}</td>
            <td class="text-white">${r.earnedPoints} / ${r.totalPoints}</td>
            <td class="fw-bold text-quiz">${r.percent}%</td>
            <td>
                <span class="badge bg-${r.isPassed ? 'success' : 'danger'}">
                    ${r.isPassed ? 'ผ่าน' : 'ไม่ผ่าน'}
                </span>
            </td>
            <td class="text-subtle small">${dateStr}</td>
        `;
        tbody.appendChild(tr);
    });
}

// 🧹 ล้างรายชื่อและผลสอบทั้งหมดของแบบทดสอบปัจจุบัน (เริ่มรอบใหม่)
async function clearQuizResponses() {
    if (!currentQuiz) return;
    const msg = 'ต้องการล้างรายชื่อและผลสอบทั้งหมดของแบบทดสอบนี้ใช่หรือไม่? (ไม่สามารถกู้คืนได้)';
    const swal = typeof getCyberSwal === 'function' ? getCyberSwal() : null;
    if (swal) {
        const result = await swal.fire({
            icon: 'warning',
            title: 'ล้างรายชื่อ (เริ่มรอบใหม่)?',
            text: msg,
            showCancelButton: true,
            confirmButtonText: 'ล้างข้อมูล',
            cancelButtonText: 'ยกเลิก'
        });
        if (!result.isConfirmed) return;
    } else if (!confirm(msg)) {
        return;
    }

    saveLocalQuizResponses(currentQuiz.id, []);
    if (window.supabaseClient && isSupabaseTableAvailable) {
        try {
            await window.supabaseClient.from('gyver_quiz_responses').delete().eq('quiz_id', currentQuiz.id);
        } catch (e) {
            console.warn('Could not clear responses on Supabase', e);
        }
    }
    renderAnalyticsView();
    const toast = getCyberToast();
    if (toast) toast.fire({ icon: 'success', title: 'ล้างรายชื่อเรียบร้อย พร้อมเริ่มรอบใหม่' });
}
window.clearQuizResponses = clearQuizResponses;

function exportQuizResultsCSV() {
    if (!currentQuiz) return;
    const responses = getLocalQuizResponses(currentQuiz.id);
    if (responses.length === 0) {
        const swal = getCyberSwal();
        if (swal) {
            swal.fire({
                icon: 'info',
                title: 'ยังไม่มีข้อมูล',
                text: 'ยังไม่มีประวัติการสอบสำหรับส่งออกไฟล์ CSV',
                confirmButtonText: 'เข้าใจแล้ว'
            });
        } else {
            alert('ไม่มีข้อมูลสำหรับส่งออก CSV');
        }
        return;
    }

    let csv = '\uFEFF'; // UTF-8 BOM
    csv += 'อันดับ,ชื่อผู้เข้าสอบ,ห้อง/ชั้น,คะแนนที่ได้,คะแนนเต็ม,ร้อยละ,สถานะ,เวลาที่ส่ง\n';

    const sorted = [...responses].sort((a, b) => b.percent - a.percent);
    sorted.forEach((r, idx) => {
        csv += `"${idx + 1}","${r.studentName}","${r.studentRoom || ''}","${r.earnedPoints}","${r.totalPoints}","${r.percent}%","${r.isPassed ? 'ผ่าน' : 'ไม่ผ่าน'}","${r.submittedAt}"\n`;
    });

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `QuizResults_${currentQuiz.title}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
}

// ====================================================
// 7. Modals & Helpers
// ====================================================

function showQuizShareModal() {
    if (!currentQuiz) return;
    openShareModalForId(currentQuiz.id);
}

function openShareModalForId(quizId) {
    const shareUrl = `${window.location.origin}${window.location.pathname}?id=${quizId}&mode=taker`;
    const input = document.getElementById('share-url-input');
    const qrImg = document.getElementById('qr-code-img');

    if (input) input.value = shareUrl;
    if (qrImg) qrImg.src = `https://api.qrserver.com/v1/create-qr-code/?size=250x250&data=${encodeURIComponent(shareUrl)}`;

    const modal = new bootstrap.Modal(document.getElementById('shareModal'));
    modal.show();
}

function copyQuizShareUrl() {
    const input = document.getElementById('share-url-input');
    if (!input) return;
    input.select();
    document.execCommand('copy');

    const toast = getCyberToast();
    if (toast) {
        toast.fire({
            icon: 'success',
            title: 'คัดลอกลิงก์แบบทดสอบเรียบร้อยแล้ว!'
        });
    } else {
        alert('คัดลอกลิงก์แบบทดสอบเรียบร้อยแล้ว!');
    }
}

function downloadQrCode() {
    const qrImg = document.getElementById('qr-code-img');
    if (!qrImg || !qrImg.src) return;
    const a = document.createElement('a');
    a.href = qrImg.src;
    a.download = `QRCode_GyverQuiz.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
}

function hideAllViews() {
    [
        'view-list-container',
        'view-builder-container',
        'view-taker-container',
        'view-result-container',
        'view-analytics-container'
    ].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.classList.add('d-none');
    });
}

function updateUrlQuery(id, mode) {
    const url = new URL(window.location.href);
    if (id) url.searchParams.set('id', id);
    else url.searchParams.delete('id');

    if (mode) url.searchParams.set('mode', mode);
    else url.searchParams.delete('mode');

    window.history.pushState({}, '', url);
}

function generateId() {
    return 'q_' + Math.random().toString(36).substr(2, 9);
}

function escapeHtml(str) {
    if (!str) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

/**
 * 🎨 จัดรูปแบบโจทย์คำถาม: แยกบรรทัดโค้ดใส่กล่อง Code Block และจัดข้อความภาษาไทย
 */
function formatQuizTitleHtml(title) {
    if (!title) return '';
    const lines = title.split('\n');
    if (lines.length === 1) {
        return `<span class="quiz-formatted-content">${escapeHtml(title)}</span>`;
    }

    let html = '';
    let codeBuffer = [];

    const flushCode = () => {
        if (codeBuffer.length > 0) {
            html += `<pre class="quiz-code-block">${escapeHtml(codeBuffer.join('\n'))}</pre>`;
            codeBuffer = [];
        }
    };

    lines.forEach((line) => {
        const trimmed = line.trim();
        const isCode = trimmed && (
            line.startsWith('    ') || line.startsWith('\t') ||
            /^(print|input|if|elif|else:|while|for|def|return|import|from|class)\b/.test(trimmed) ||
            /^[a-zA-Z_]\w*\s*(=|\+=|-=|\*=|\/\/=)\s*/.test(trimmed) ||
            /\b(==|!=|<=|>=|\/\/|\*\*|%)\b/.test(trimmed)
        );

        if (isCode) {
            codeBuffer.push(line);
        } else {
            if (codeBuffer.length > 0 && trimmed === '') {
                codeBuffer.push('');
            } else {
                flushCode();
                if (trimmed) {
                    html += `<div class="quiz-formatted-content mb-1">${escapeHtml(line)}</div>`;
                } else {
                    html += `<div class="mb-1">&nbsp;</div>`;
                }
            }
        }
    });
    flushCode();
    return html || `<div class="quiz-formatted-content">${escapeHtml(title)}</div>`;
}

// ====================================================
// 📥 Quick / Batch Import System
// ====================================================

function openBatchImportModal() {
    const modalEl = document.getElementById('batchImportModal');
    if (modalEl && typeof bootstrap !== 'undefined') {
        const modal = bootstrap.Modal.getOrCreateInstance(modalEl);
        modal.show();
    }
}

function loadPythonPresetQuestions() {
    const qTextarea = document.getElementById('batch-import-questions-textarea');
    const aTextarea = document.getElementById('batch-import-answers-textarea');
    const oldTextarea = document.getElementById('batch-import-textarea');

    const fullPreset = typeof PYTHON_EXAM_PRESET_TEXT !== 'undefined' ? PYTHON_EXAM_PRESET_TEXT : getPythonExamPresetText();
    const answerSplitMatch = fullPreset.match(/(?:✅\s*เฉลย|เฉลยคำตอบ|เฉลย)([\s\S]*)$/i);

    const qPart = answerSplitMatch ? fullPreset.substring(0, answerSplitMatch.index).trim() : fullPreset;
    const aPart = answerSplitMatch ? answerSplitMatch[1].trim() : '';

    if (qTextarea) {
        qTextarea.value = qPart;
        qTextarea.focus();
    }
    if (aTextarea) {
        aTextarea.value = aPart;
    }
    if (oldTextarea) {
        oldTextarea.value = fullPreset;
    }

    const swal = getCyberSwal();
    if (swal) {
        swal.fire({
            icon: 'info',
            title: 'โหลดตัวอย่างข้อสอบ 20 ข้อแล้ว ✨',
            html: 'โจทย์ 20 ข้อถูกใส่ใน <b>ฝั่งซ้าย</b> และเฉลยถูกแยกใส่ใน <b>ฝั่งขวา</b> เรียบร้อยครับ',
            timer: 2000,
            showConfirmButton: false
        });
    }
}

function executeBatchImport() {
    const qTextarea = document.getElementById('batch-import-questions-textarea');
    const aTextarea = document.getElementById('batch-import-answers-textarea');
    const oldTextarea = document.getElementById('batch-import-textarea');

    const qText = qTextarea ? qTextarea.value.trim() : (oldTextarea ? oldTextarea.value.trim() : '');
    const aText = aTextarea ? aTextarea.value.trim() : '';

    if (!qText) {
        const swal = getCyberSwal();
        if (swal) {
            swal.fire({
                icon: 'warning',
                title: 'กรุณาวางโจทย์ข้อสอบ',
                text: 'โปรดวางเนื้อหาโจทย์คำถามและตัวเลือก (A-D) ในฝั่งซ้ายก่อนกดนำเข้าครับ'
            });
        } else {
            alert('กรุณาวางโจทย์ข้อสอบในฝั่งซ้าย');
        }
        return;
    }

    const defaultPoints = Number(document.getElementById('import-default-points')?.value) || 1;
    const isReplace = document.getElementById('import-mode-replace')?.checked ?? true;

    const parsedQuestions = parseRawQuizText(qText, aText, defaultPoints);

    if (!parsedQuestions || parsedQuestions.length === 0) {
        const swal = getCyberSwal();
        if (swal) {
            swal.fire({
                icon: 'error',
                title: 'ไม่สามารถแยกข้อสอบได้',
                text: 'กรุณาตรวจสอบว่าในฝั่งซ้ายมีรูปแบบ "ข้อที่ 1 ... A. ... B. ... C. ... D." และมีตัวเลือกอย่างน้อย 2 ช้อยส์ต่อข้อหรือไม่'
            });
        } else {
            alert('ไม่สามารถแยกข้อสอบได้');
        }
        return;
    }

    if (!currentQuiz) {
        createNewQuiz();
    }

    if (isReplace) {
        currentQuiz.questions = parsedQuestions;
        if (qText.includes('Python') || qText.includes('print(') || qText.includes('while')) {
            currentQuiz.title = 'แบบทดสอบภาษา Python พื้นฐาน (' + parsedQuestions.length + ' ข้อ)';
            currentQuiz.description = 'ทดสอบความรู้ภาษา Python: คำสั่งพื้นฐาน ตัวแปร โอเปอเรเตอร์ if-else และลูป while พร้อมโจทย์วิเคราะห์โค้ด';
            const titleInput = document.getElementById('builder-quiz-title');
            const descInput = document.getElementById('builder-quiz-desc');
            if (titleInput) titleInput.value = currentQuiz.title;
            if (descInput) descInput.value = currentQuiz.description;
        }
    } else {
        if (!currentQuiz.questions) currentQuiz.questions = [];
        currentQuiz.questions = currentQuiz.questions.concat(parsedQuestions);
    }

    saveCurrentQuiz();
    renderQuestionsBuilder();

    // Hide modal
    const modalEl = document.getElementById('batchImportModal');
    if (modalEl && typeof bootstrap !== 'undefined') {
        const modal = bootstrap.Modal.getInstance(modalEl);
        if (modal) modal.hide();
    }

    const swal = getCyberSwal();
    if (swal) {
        swal.fire({
            icon: 'success',
            title: `นำเข้าข้อสอบสำเร็จ ${parsedQuestions.length} ข้อ! 🎉`,
            html: `ระบบประมวลผลแยกโจทย์และเฉลยจากทั้ง 2 ฝั่งเรียบร้อยแล้ว<br><span class="text-subtle small">คุณสามารถแก้ไขเพิ่มเติม หรือกด "สุ่มสร้าง 20 ชุด" เพื่อเปิดห้องสอบได้ทันที</span>`,
            timer: 2600,
            showConfirmButton: false
        });
    }
}

/**
 * 🧩 Parser แยกคำตอบ (Answer Keys) จากข้อความฝั่งขวา
 */
function parseAnswersKeyText(answersText) {
    const answersMap = {};
    if (!answersText || typeof answersText !== 'string') return answersMap;

    const lines = answersText.split('\n');
    for (const line of lines) {
        let trimmed = line.trim();
        if (!trimmed) continue;
        if (trimmed.startsWith('ข้อ\t') || trimmed.startsWith('ข้อ ') || trimmed.startsWith('|--') || trimmed.startsWith('===')) continue;

        // Clean markdown table pipes
        trimmed = trimmed.replace(/^\|/, '').replace(/\|$/, '');

        // Pattern 1: Multiple comma/space separated answers in one line (e.g., "1.B, 2.C, 3.D" or "1:B 2:C")
        const multiMatches = [...trimmed.matchAll(/(?:ข้อที่|ข้อ)?\s*(\d+)[\.\)\:\s-]+\s*([A-Dก-ง])(?![a-zA-Zก-๙])/gi)];
        if (multiMatches.length > 1) {
            multiMatches.forEach(m => {
                const qNum = parseInt(m[1], 10);
                const letter = m[2].toUpperCase().replace('ก', 'A').replace('ข', 'B').replace('ค', 'C').replace('ง', 'D');
                answersMap[qNum] = { letter, topic: '' };
            });
            continue;
        }

        // Pattern 2: Single line e.g. "1 B print()", "| 1 | B |", "ข้อ 1 ตอบ B", "1. B"
        const m = trimmed.match(/(?:ข้อที่|ข้อ)?\s*(\d+)[\.\)\:\s|\t-]+\s*(?:ตอบ\s*)?([A-Dก-ง])(?:\s*\|?\s*(.*))?$/i);
        if (m) {
            const qNum = parseInt(m[1], 10);
            const letter = m[2].toUpperCase().replace('ก', 'A').replace('ข', 'B').replace('ค', 'C').replace('ง', 'D');
            const topic = (m[3] || '').replace(/\|/g, '').trim();
            answersMap[qNum] = { letter, topic };
        }
    }
    return answersMap;
}

/**
 * 🧩 Parser แยกข้อความข้อสอบดิบ -> Object คำถามและตัวเลือก (รองรับทั้ง 2 ฝั่ง และโหมดรวมเดิม)
 */
function parseRawQuizText(questionsText, answersText = '', defaultPoints = 1) {
    if (typeof answersText === 'number') {
        defaultPoints = answersText;
        answersText = '';
    }

    let qText = questionsText || '';
    let aText = answersText || '';

    // If answersText is empty, check if questionsText has an embedded answer key (like old format)
    if (!aText) {
        const answerSplitMatch = qText.match(/(?:✅\s*เฉลย|เฉลยคำตอบ|เฉลย)([\s\S]*)$/i);
        if (answerSplitMatch) {
            aText = answerSplitMatch[1];
            qText = qText.substring(0, answerSplitMatch.index);
        }
    }

    // 1. Parse Answers Map
    const answersMap = parseAnswersKeyText(aText);

    // 2. Split Questions
    const qBlocks = qText.split(/(?=(?:^|\n)\s*(?:ข้อที่|ข้อ)\s*\d+|(?:^|\n)\s*\d+[\.\)]\s+)/i)
        .map(b => b.trim())
        .filter(b => b.length > 0);

    const questions = [];

    qBlocks.forEach((block, idx) => {
        const headerMatch = block.match(/^(?:(?:ข้อที่|ข้อ)\s*(\d+)|\s*(\d+)[\.\)])[^\n]*/i);
        const qNum = headerMatch ? parseInt(headerMatch[1] || headerMatch[2], 10) : (idx + 1);

        let content = block;
        if (headerMatch) {
            content = content.substring(headerMatch[0].length).trim();
        }

        // Find choices: A., B., C., D. or A), B) or ก., ข., ค., ง.
        const choiceMarkerRegex = /(?:^|\n)\s*([A-Dก-ง])[\.\)]\s*/gi;
        const matches = [...content.matchAll(choiceMarkerRegex)];

        if (matches.length >= 2) {
            const firstChoiceIdx = matches[0].index;
            const questionTitle = content.substring(0, firstChoiceIdx).trim();

            const options = [];
            for (let i = 0; i < matches.length; i++) {
                const start = matches[i].index + matches[i][0].length;
                const end = (i + 1 < matches.length) ? matches[i + 1].index : content.length;
                const optText = content.substring(start, end).trim();
                options.push({
                    letter: matches[i][1].toUpperCase().replace('ก', 'A').replace('ข', 'B').replace('ค', 'C').replace('ง', 'D'),
                    text: optText
                });
            }

            const ansInfo = answersMap[qNum];
            let correctAnswer = '';
            if (ansInfo && ansInfo.letter) {
                const targetOpt = options.find(o => o.letter === ansInfo.letter);
                if (targetOpt) correctAnswer = targetOpt.text;
            }
            if (!correctAnswer && options.length > 0) {
                correctAnswer = options[0].text;
            }

            questions.push({
                id: 'q_' + Math.random().toString(36).substr(2, 9),
                title: questionTitle,
                type: 'radio',
                points: defaultPoints,
                options: options.map(o => o.text),
                correctAnswer: correctAnswer,
                explanation: ansInfo?.topic ? `เรื่อง ${ansInfo.topic}` : ''
            });
        }
    });

    return questions;
}

/**
 * 🤖 AI PROMPT GENERATOR: สร้างคำสั่งสำหรับนำไปสั่ง ChatGPT / Gemini / Claude
 */
function openAiPromptModal() {
    updateGeneratedAiPrompt();
    const modalEl = document.getElementById('aiPromptModal');
    if (modalEl && typeof bootstrap !== 'undefined') {
        const modal = bootstrap.Modal.getOrCreateInstance(modalEl);
        modal.show();
    }
}

function updateGeneratedAiPrompt() {
    const topic = document.getElementById('ai-prompt-topic')?.value.trim() || 'ภาษา Python พื้นฐาน (ตัวแปร, if-else, while loop)';
    const grade = document.getElementById('ai-prompt-grade')?.value || 'มัธยมศึกษาปีที่ 4';
    const count = document.getElementById('ai-prompt-count')?.value || '20';
    const difficulty = document.getElementById('ai-prompt-difficulty')?.value || 'ปานกลาง (มีโจทย์วิเคราะห์โค้ด)';

    const promptText = `ช่วยออกข้อสอบปรนัย 4 ตัวเลือก วิชา/เรื่อง: "${topic}"
สำหรับนักเรียนระดับ: ${grade}
จำนวน: ${count} ข้อ
ระดับความยาก: ${difficulty}

⚠️ ข้อกำหนดสำคัญมาก: กรุณาจัดโครงสร้างคำตอบโดยแบ่งเป็น "2 ส่วนชัดเจน" ตามรูปแบบด้านล่างนี้เท่านั้น เพื่อให้นำไปคัดลอกวางลงในระบบตรวจข้อสอบอัตโนมัติได้ทันที:

====================
ส่วนที่ 1: โจทย์และตัวเลือก
====================
(ให้เขียนโจทย์คำถามและตัวเลือก A, B, C, D ตามลำดับ หากมีโค้ดโปรแกรมให้ขึ้นบรรทัดใหม่และจัดย่อหน้าให้ถูกต้อง ห้ามใส่เฉลยในส่วนนี้)

ข้อที่ 1
[คำถามโจทย์ข้อที่ 1]
A. [ตัวเลือกที่ 1]
B. [ตัวเลือกที่ 2]
C. [ตัวเลือกที่ 3]
D. [ตัวเลือกที่ 4]

ข้อที่ 2
[คำถามโจทย์ข้อที่ 2]
A. [ตัวเลือกที่ 1]
B. [ตัวเลือกที่ 2]
C. [ตัวเลือกที่ 3]
D. [ตัวเลือกที่ 4]

(เขียนต่อไปจนครบ ${count} ข้อ)

====================
ส่วนที่ 2: เฉลยคำตอบ
====================
(ให้ขึ้นบรรทัดใหม่ในรูปแบบ "หมายเลขข้อ [เว้นวรรค] ตัวเลือกที่ถูก (A-D) [เว้นวรรค] คำอธิบายสั้นๆ")

1 [A/B/C/D] [คำอธิบายสั้นๆ]
2 [A/B/C/D] [คำอธิบายสั้นๆ]
3 [A/B/C/D] [คำอธิบายสั้นๆ]
(เขียนต่อไปจนครบ ${count} ข้อ)`;

    const textarea = document.getElementById('ai-generated-prompt-text');
    if (textarea) {
        textarea.value = promptText;
    }
}

function copyAiPromptToClipboard() {
    const textarea = document.getElementById('ai-generated-prompt-text');
    if (!textarea || !textarea.value) return;

    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(textarea.value).then(() => {
            notifyAiPromptCopied();
        }).catch(() => {
            fallbackCopyText(textarea);
        });
    } else {
        fallbackCopyText(textarea);
    }
}

function fallbackCopyText(textarea) {
    textarea.focus();
    textarea.select();
    try {
        document.execCommand('copy');
        notifyAiPromptCopied();
    } catch (e) {
        alert('กรุณากด Ctrl+C เพื่อคัดลอกข้อความในกล่องครับ');
    }
}

function notifyAiPromptCopied() {
    const swal = getCyberSwal();
    if (swal) {
        swal.fire({
            icon: 'success',
            title: 'คัดลอก Prompt สำเร็จ! 📋',
            html: 'นำคำสั่งนี้ไปวางใน <b>ChatGPT / Gemini / Claude</b> ได้เลย<br><span class="text-subtle small mt-1 d-inline-block">เมื่อ AI ส่งข้อสอบกลับมา ให้นำโจทย์มาวางฝั่งซ้าย และเฉลยวางฝั่งขวาครับ</span>',
            timer: 3200,
            showConfirmButton: false
        });
    } else {
        alert('คัดลอก Prompt สำเร็จ! นำไปวางใน ChatGPT/Gemini ได้เลย');
    }
}

function getPythonExamPresetText() {
    return `ข้อที่ 1 ⭐

คำสั่งใดใช้สำหรับแสดงข้อความบนหน้าจอ?

A. input()
B. print()
C. int()
D. if

ข้อที่ 2 ⭐

คำสั่งใดใช้รับข้อมูลจากผู้ใช้?

A. print()
B. if()
C. input()
D. while()

ข้อที่ 3 ⭐

ข้อใดเป็นการกำหนดค่าตัวแปรที่ถูกต้อง?

A. 399 = price
B. price == 399
C. price = 399
D. price : 399

ข้อที่ 4 ⭐

ถ้าร้านครูปุ่นมีหมู 50 ชิ้น และใช้ไป 20 ชิ้น โค้ดใดใช้คำนวณหมูที่เหลือ?

A. 50 + 20
B. 50 - 20
C. 50 * 20
D. 50 / 20

ข้อที่ 5 ⭐

ผลลัพธ์ของโค้ดนี้คืออะไร?

price = 100
qty = 3
total = price * qty

print(total)

A. 103
B. 97
C. 300
D. 30

ข้อที่ 6 ⭐⭐

ผลลัพธ์ของโค้ดนี้คืออะไร?

print(17 // 5)

A. 2
B. 3
C. 3.4
D. 5

ข้อที่ 7 ⭐⭐

ผลลัพธ์ของโค้ดนี้คืออะไร?

print(17 % 5)

A. 2
B. 3
C. 3.4
D. 5

ข้อที่ 8 ⭐⭐

ผลลัพธ์ของโค้ดนี้คืออะไร?

print(2 ** 3)

A. 5
B. 6
C. 8
D. 9

ข้อที่ 9 ⭐⭐

ถ้า

price = 399

เงื่อนไขใดเป็น True?

A. price < 399
B. price > 399
C. price == 399
D. price != 399

ข้อที่ 10 ⭐⭐

ผลลัพธ์ของโค้ดนี้คืออะไร?

money = 500

if money >= 399:
    print("กินบุฟเฟต์ได้")
else:
    print("เงินไม่พอ")

A. เงินไม่พอ
B. กินบุฟเฟต์ได้
C. 500
D. Error

ข้อที่ 11 ⭐⭐

ถ้าต้องการตรวจสอบ 2 กรณี เช่น ผ่าน / ไม่ผ่าน ควรใช้คำสั่งใด?

A. if-else
B. while
C. print
D. input

ข้อที่ 12 ⭐⭐⭐

ผลลัพธ์ของโค้ดนี้คืออะไร?

score = 75

if score >= 80:
    print("เกรด A")
elif score >= 70:
    print("เกรด B")
else:
    print("เกรด C")

A. เกรด A
B. เกรด B
C. เกรด C
D. Error

ข้อที่ 13 ⭐⭐⭐

ร้านครูปุ่นให้ส่วนลดเมื่อลูกค้าเป็นสมาชิก และ ซื้ออาหารครบ 500 บาท

ควรใช้ operator ใด?

A. or
B. not
C. and
D. %

ข้อที่ 14 ⭐⭐⭐

กำหนดว่า

member = True
money = 600

ผลลัพธ์ของโค้ดคืออะไร?

if member and money >= 500:
    print("ได้รับส่วนลด")
else:
    print("ไม่ได้รับส่วนลด")

A. ได้รับส่วนลด
B. ไม่ได้รับส่วนลด
C. True
D. Error

ข้อที่ 15 ⭐⭐⭐

ร้านครูปุ่นจะให้ส่วนลด ถ้าลูกค้า เป็นสมาชิก หรือ ใช้จ่ายตั้งแต่ 1,000 บาทขึ้นไป

ควรใช้ operator ใด?

A. and
B. or
C. not
D. ==

ข้อที่ 16 ⭐⭐⭐

ถ้าต้องการเพิ่มค่าตัวแปร total อีก 100 บาท ข้อใดถูกต้อง?

A. total =+ 100
B. total += 100
C. total == 100
D. total ++ 100

ข้อที่ 17 ⭐⭐⭐

คำสั่ง while มีหน้าที่หลักคืออะไร?

A. รับข้อมูล
B. แสดงข้อความ
C. ทำงานซ้ำตามเงื่อนไข
D. คำนวณเปอร์เซ็นต์

ข้อที่ 18 ⭐⭐⭐⭐

ผลลัพธ์ของโค้ดนี้คืออะไร?

count = 1

while count <= 3:
    print(count)
    count += 1

A.

1
2
3

B.

1
2
3
4

C.

0
1
2

D. โปรแกรมไม่หยุด

ข้อที่ 19 ⭐⭐⭐⭐

จากโค้ดต่อไปนี้ มีปัญหาอะไร?

count = 1

while count <= 5:
    print(count)

A. print() ใช้ไม่ได้
B. while ใช้ไม่ได้
C. count ไม่ถูกเพิ่มค่า ทำให้เกิด Loop ไม่รู้จบ
D. ต้องใช้ if แทน

ข้อที่ 20 ⭐⭐⭐⭐⭐

ร้านครูปุ่นมีหมู 30 ชิ้น ลูกค้าหยิบครั้งละ 4 ชิ้น จนกว่าหมูจะเหลือน้อยกว่า 4 ชิ้น

โค้ดใดถูกต้อง?

A.

pork = 30

while pork >= 4:
    pork -= 4

B.

pork = 30

while pork <= 4:
    pork -= 4

C.

pork = 30

while pork >= 4:
    pork += 4

D.

pork = 30

if pork >= 4:
    pork -= 4

✅ เฉลย
ข้อ	คำตอบ	เรื่อง
1	B	print()
2	C	input()
3	C	ตัวแปร
4	B	-
5	C	*
6	B	//
7	A	%
8	C	**
9	C	==
10	B	if-else
11	A	if-else
12	B	elif
13	C	and
14	A	and
15	B	or
16	B	+=
17	C	while
18	A	while + +=
19	C	Infinite Loop
20	A	while + -=`;
}

const PYTHON_EXAM_PRESET_TEXT = getPythonExamPresetText();

/**
 * ====================================================
 * 📚 Question Bank (คลังข้อสอบ) Engine & Import Logic
 * ====================================================
 */
let qbState = {
    sourceType: 'subjects', // 'subjects' | 'quizzes'
    subjectsData: {}, // { "subject_key": [questions] }
    quizzesData: [], // [quiz]
    selectedCategoryKey: '',
    questionsList: [],
    selectedQuestionIds: new Set()
};

function normalizeQuestion(q) {
    if (!q) return null;

    let title = q.title || q.q || q.question || q.question_text || 'คำถามไม่มีชื่อ';
    
    let options = [];
    if (Array.isArray(q.options) && q.options.length > 0) {
        options = q.options.map(opt => String(opt || ''));
    } else if (Array.isArray(q.choices) && q.choices.length > 0) {
        options = q.choices.map(c => String(c || ''));
    }

    let correctAnswer = q.correctAnswer;
    if (correctAnswer === undefined || correctAnswer === null || correctAnswer === '') {
        if (typeof q.correct === 'number' && options.length > q.correct) {
            correctAnswer = options[q.correct];
        } else if (typeof q.correct === 'string') {
            correctAnswer = q.correct;
        } else if (options.length > 0) {
            correctAnswer = options[0];
        }
    }

    let type = q.type || 'radio';
    if (options.length === 2 && (options.includes('ถูก') || options.includes('ผิด'))) {
        type = 'tf';
    }

    return {
        id: q.id || ('q_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5)),
        title: String(title),
        type: type,
        points: Number(q.points) || 1,
        options: options,
        correctAnswer: String(correctAnswer || '')
    };
}

async function openQuestionBankModal() {
    qbState.selectedQuestionIds.clear();
    qbState.sourceType = 'subjects';

    const sourceSelect = document.getElementById('qb-source-type');
    if (sourceSelect) sourceSelect.value = 'subjects';

    const searchInput = document.getElementById('qb-search-input');
    if (searchInput) searchInput.value = '';

    const selectAllCb = document.getElementById('qb-select-all-checkbox');
    if (selectAllCb) selectAllCb.checked = false;

    // Load Data
    await loadQBData();

    // Show Modal
    const modalEl = document.getElementById('questionBankModal');
    if (modalEl && typeof bootstrap !== 'undefined') {
        const modal = bootstrap.Modal.getOrCreateInstance(modalEl);
        modal.show();
    }
}

async function loadQBData() {
    // 1. Load subjects from Supabase / LocalStorage / Preset
    let subjectsObj = {};
    if (window.supabaseClient && isSupabaseTableAvailable) {
        try {
            const { data } = await window.supabaseClient.from('quiz_subjects').select('id, name, code, created_at').limit(50);
            if (data && data.length > 0) {
                data.forEach(s => {
                    if (s.subject_key && Array.isArray(s.questions) && s.questions.length > 0) {
                        subjectsObj[s.subject_key] = s.questions;
                    }
                });
            }
        } catch (e) {}
    }

    if (Object.keys(subjectsObj).length === 0) {
        try {
            const raw = localStorage.getItem('gyver_quiz_subjects');
            if (raw) subjectsObj = JSON.parse(raw);
        } catch (e) {}
    }

    // Auto seed Preset if empty
    if (Object.keys(subjectsObj).length === 0 && typeof parseRawQuizText === 'function' && typeof getPythonExamPresetText === 'function') {
        const pyQs = parseRawQuizText(getPythonExamPresetText(), 1);
        if (pyQs && pyQs.length > 0) {
            subjectsObj['📚 คลังวิชา Python พื้นฐาน (20 ข้อ)'] = pyQs;
        }
    }

    qbState.subjectsData = subjectsObj;

    // 2. Load quizzes from quizzesList
    qbState.quizzesData = (quizzesList || []).filter(q => Array.isArray(q.questions) && q.questions.length > 0);

    // Populate Category Dropdown & Questions
    updateQBCategoryDropdown();
}

function onQBSourceTypeChange() {
    const sourceSelect = document.getElementById('qb-source-type');
    if (sourceSelect) qbState.sourceType = sourceSelect.value;
    qbState.selectedQuestionIds.clear();

    const selectAllCb = document.getElementById('qb-select-all-checkbox');
    if (selectAllCb) selectAllCb.checked = false;

    updateQBCategoryDropdown();
}

function updateQBCategoryDropdown() {
    const catSelect = document.getElementById('qb-category-select');
    if (!catSelect) return;

    if (qbState.sourceType === 'subjects') {
        const keys = Object.keys(qbState.subjectsData || {});
        if (keys.length === 0) {
            catSelect.innerHTML = '<option value="">ยังไม่มีข้อมูลคลังรายวิชา</option>';
            qbState.selectedCategoryKey = '';
        } else {
            catSelect.innerHTML = keys.map((k, idx) => `
                <option value="${escapeHtml(k)}" ${idx === 0 ? 'selected' : ''}>
                    📚 ${escapeHtml(k)} (${(qbState.subjectsData[k] || []).length} ข้อ)
                </option>
            `).join('');
            qbState.selectedCategoryKey = keys[0] || '';
        }
    } else {
        const quizzes = qbState.quizzesData || [];
        if (quizzes.length === 0) {
            catSelect.innerHTML = '<option value="">ยังไม่มีแบบทดสอบเดิม</option>';
            qbState.selectedCategoryKey = '';
        } else {
            catSelect.innerHTML = quizzes.map((q, idx) => `
                <option value="${escapeHtml(q.id)}" ${idx === 0 ? 'selected' : ''}>
                    📝 ${escapeHtml(q.title)} (${(q.questions || []).length} ข้อ)
                </option>
            `).join('');
            qbState.selectedCategoryKey = quizzes[0]?.id || '';
        }
    }

    renderQBQuestionsList();
}

function renderQBQuestionsList() {
    const catSelect = document.getElementById('qb-category-select');
    if (catSelect) qbState.selectedCategoryKey = catSelect.value;

    const searchInput = document.getElementById('qb-search-input');
    const query = searchInput ? searchInput.value.trim().toLowerCase() : '';

    let rawQuestions = [];
    if (qbState.sourceType === 'subjects') {
        rawQuestions = qbState.subjectsData[qbState.selectedCategoryKey] || [];
    } else {
        const quiz = qbState.quizzesData.find(q => String(q.id) === String(qbState.selectedCategoryKey));
        rawQuestions = quiz ? (quiz.questions || []) : [];
    }

    // Normalize questions schema ({ q, choices, correct } -> { title, options, correctAnswer })
    let questions = rawQuestions.map((rawQ, idx) => {
        const norm = normalizeQuestion(rawQ);
        norm.tempQbId = rawQ.id || `qb_q_${idx}`;
        return norm;
    });

    // Filter by search query
    if (query) {
        questions = questions.filter(q => {
            const titleMatch = (q.title || '').toLowerCase().includes(query);
            const optionsMatch = Array.isArray(q.options) && q.options.some(opt => String(opt).toLowerCase().includes(query));
            return titleMatch || optionsMatch;
        });
    }

    qbState.questionsList = questions;

    // Update total count badge
    const totalBadge = document.getElementById('qb-total-count-badge');
    if (totalBadge) totalBadge.textContent = `${questions.length} ข้อ`;

    const container = document.getElementById('qb-questions-container');
    if (!container) return;

    if (questions.length === 0) {
        container.innerHTML = `
            <div class="col-12 text-center py-5 text-subtle">
                <i class="bi bi-inbox fs-1 d-block mb-2 text-secondary"></i>
                <h5>ไม่พบโจทย์คำถามในหมวดนี้</h5>
                <p class="small text-subtle m-0">กรุณาเลือกหมวดวิชาอื่น หรือเปลี่ยนคำค้นหาครับ</p>
            </div>
        `;
        updateQBSelectionCounters();
        return;
    }

    container.innerHTML = questions.map((q, idx) => {
        const qId = q.tempQbId || `qb_q_${idx}`;
        const isSelected = qbState.selectedQuestionIds.has(qId);
        const optionsList = Array.isArray(q.options) ? q.options : [];

        let typeBadgeHtml = '<span class="badge bg-primary-subtle text-primary border border-primary-subtle">ปรนัย</span>';
        if (q.type === 'tf' || optionsList.length === 2) {
            typeBadgeHtml = '<span class="badge bg-warning-subtle text-warning border border-warning-subtle">ถูก / ผิด</span>';
        } else if (q.type === 'star') {
            typeBadgeHtml = '<span class="badge bg-info-subtle text-info border border-info-subtle">⭐ ประเมินดาว</span>';
        } else if (q.type === 'subjective') {
            typeBadgeHtml = '<span class="badge bg-success-subtle text-success border border-success-subtle">อัตนัย</span>';
        }

        return `
            <div class="col-12 col-md-6">
                <div class="qb-card ${isSelected ? 'is-selected' : ''}" onclick="toggleQBQuestionSelection('${qId}')">
                    <div class="d-flex justify-content-between align-items-start gap-2 mb-2">
                        <div class="d-flex align-items-center gap-2">
                            <input class="form-check-input cursor-pointer" type="checkbox" id="cb_${qId}" ${isSelected ? 'checked' : ''} onclick="event.stopPropagation(); toggleQBQuestionSelection('${qId}')">
                            <span class="fw-bold text-white small">ข้อที่ ${idx + 1}</span>
                        </div>
                        <div class="d-flex align-items-center gap-1">
                            ${typeBadgeHtml}
                            <span class="badge bg-dark text-subtle font-mono small">${q.points || 1} คะแนน</span>
                        </div>
                    </div>
                    <div class="fw-bold text-white mb-2 text-truncate-2 small" style="line-height: 1.4;">
                        ${escapeHtml(q.title || 'คำถามไม่มีชื่อ')}
                    </div>
                    ${optionsList.length > 0 ? `
                        <div class="row g-1 pt-1 border-top border-secondary small text-subtle">
                            ${optionsList.slice(0, 4).map((opt, oIdx) => {
                                const labels = ['A', 'B', 'C', 'D'];
                                const isCorrect = q.correctAnswer === opt || q.correctAnswer === labels[oIdx];
                                return `
                                    <div class="col-6 text-truncate ${isCorrect ? 'text-success fw-bold' : ''}">
                                        <span class="font-mono text-subtle me-1">${labels[oIdx] || oIdx + 1}.</span>${escapeHtml(opt)} ${isCorrect ? '✓' : ''}
                                    </div>
                                `;
                            }).join('')}
                        </div>
                    ` : ''}
                </div>
            </div>
        `;
    }).join('');

    updateQBSelectionCounters();
}

function toggleQBQuestionSelection(qId) {
    if (qbState.selectedQuestionIds.has(qId)) {
        qbState.selectedQuestionIds.delete(qId);
    } else {
        qbState.selectedQuestionIds.add(qId);
    }

    const card = document.querySelector(`.qb-card[onclick*="${qId}"]`);
    const cb = document.getElementById(`cb_${qId}`);
    if (card) {
        if (qbState.selectedQuestionIds.has(qId)) {
            card.classList.add('is-selected');
        } else {
            card.classList.remove('is-selected');
        }
    }
    if (cb) cb.checked = qbState.selectedQuestionIds.has(qId);

    updateQBSelectionCounters();
}

function toggleSelectAllQB(checked) {
    const questions = qbState.questionsList || [];
    if (checked) {
        questions.forEach(q => {
            if (q.tempQbId) qbState.selectedQuestionIds.add(q.tempQbId);
        });
    } else {
        questions.forEach(q => {
            if (q.tempQbId) qbState.selectedQuestionIds.delete(q.tempQbId);
        });
    }

    renderQBQuestionsList();
}

function updateQBSelectionCounters() {
    const count = qbState.selectedQuestionIds.size;
    const badge = document.getElementById('qb-selected-counter-badge');
    const btnCount = document.getElementById('qb-btn-import-count');

    if (badge) badge.textContent = `เลือกแล้ว ${count} ข้อ`;
    if (btnCount) btnCount.textContent = count;
}

function importSelectedQBQuestions() {
    if (qbState.selectedQuestionIds.size === 0) {
        const swal = getCyberSwal();
        if (swal) {
            swal.fire({
                icon: 'warning',
                title: 'ยังไม่ได้เลือกข้อสอบ',
                text: 'กรุณาติ๊กเลือกอย่างน้อย 1 ข้อสอบเพื่อนำเข้าครับ',
                confirmButtonText: 'เข้าใจแล้ว'
            });
        } else {
            alert('กรุณาเลือกอย่างน้อย 1 ข้อสอบเพื่อนำเข้า!');
        }
        return;
    }

    if (!currentQuiz) {
        createNewQuiz();
    }
    if (!currentQuiz.questions) currentQuiz.questions = [];

    const selectedQuestions = (qbState.questionsList || []).filter(q => q.tempQbId && qbState.selectedQuestionIds.has(q.tempQbId));
    
    selectedQuestions.forEach(rawQ => {
        const norm = normalizeQuestion(rawQ);
        delete norm.tempQbId;
        norm.id = 'q_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5);
        currentQuiz.questions.push(norm);
    });

    // Close Modal
    const modalEl = document.getElementById('questionBankModal');
    if (modalEl && typeof bootstrap !== 'undefined') {
        const modal = bootstrap.Modal.getInstance(modalEl);
        if (modal) modal.hide();
    }

    // Refresh Builder UI
    renderBuilderView();

    const swal = getCyberSwal();
    if (swal) {
        swal.fire({
            icon: 'success',
            title: `นำเข้าสำเร็จ ${selectedQuestions.length} ข้อ!`,
            text: 'คำถามถูกเพิ่มเข้าสู่ควิซนี้เรียบร้อยแล้ว อย่าลืมกดบันทึกแบบทดสอบครับ',
            timer: 2000,
            showConfirmButton: false
        });
    } else {
        alert(`นำเข้าสำเร็จ ${selectedQuestions.length} ข้อ!`);
    }
}

// ====================================================
// 🐍 Python Code Runner Engine (Skulpt In-Browser)
// ====================================================
const codeMirrorInstances = {};

function resetTakerCode(qId) {
    const questionsToSearch = (activeExamQuestions && activeExamQuestions.length > 0) ? activeExamQuestions : (currentQuiz?.questions || []);
    const q = questionsToSearch.find(x => x.id === qId);
    if (!q) return;
    const defaultCode = q.codeStarter || `# 🐍 เขียนโค้ด Python ที่นี่\n`;
    if (codeMirrorInstances[qId]) {
        codeMirrorInstances[qId].setValue(defaultCode);
    }
    studentAnswers[qId] = defaultCode;
    saveTakerSession();
}

function clearTakerOutput(qId) {
    const outputEl = document.getElementById(`taker-output-${qId}`);
    if (outputEl) {
        outputEl.textContent = 'หน้าจอผลลัพธ์ว่างเปล่า...';
        outputEl.classList.remove('has-error');
    }
}

async function runTakerPython(qId) {
    const editor = codeMirrorInstances[qId];
    const code = editor ? editor.getValue() : (studentAnswers[qId] || '');
    studentAnswers[qId] = code;
    saveTakerSession();

    const outputEl = document.getElementById(`taker-output-${qId}`);
    if (outputEl) {
        outputEl.textContent = '⏳ กำลังรันโปรแกรม...\n';
        outputEl.classList.remove('has-error');
    }

    // Clear previous error highlight
    if (editor && editor._errorMark) {
        editor._errorMark.clear();
        editor._errorMark = null;
    }

    await executePythonSkulpt(code, outputEl, undefined, qId);
}

/**
 * Extract line number from Skulpt error string or object
 */
function parseSkulptLineNumberQ(err) {
    try {
        if (err && err.traceback && err.traceback.length > 0) {
            const tb = err.traceback[err.traceback.length - 1];
            if (tb && tb.lineno) return parseInt(tb.lineno, 10);
        }
    } catch(e) {}
    try {
        const str = err ? err.toString() : '';
        const m = str.match(/on line (\d+)/i) || str.match(/line (\d+)/i);
        if (m) return parseInt(m[1], 10);
    } catch(e) {}
    return null;
}

function executePythonSkulpt(code, outputEl, onInputCallback, qId) {
    return new Promise((resolve) => {
        if (typeof Sk === 'undefined') {
            if (outputEl) {
                outputEl.classList.add('has-error');
                outputEl.textContent = '❌ ระบบกำลังโหลดเครื่องมือรัน Python (Skulpt) กรุณารอสักครู่แล้วลองใหม่ครับ';
            }
            return resolve({ error: 'Skulpt not loaded' });
        }

        if (outputEl) {
            outputEl.classList.remove('has-error');
            outputEl.textContent = '';
        }

        function outf(text) {
            if (outputEl) {
                outputEl.textContent += text;
                outputEl.scrollTop = outputEl.scrollHeight;
            }
        }

        function builtinRead(x) {
            if (Sk.builtinFiles === undefined || Sk.builtinFiles["files"][x] === undefined) {
                throw "File not found: '" + x + "'";
            }
            return Sk.builtinFiles["files"][x];
        }

        Sk.configure({
            output: outf,
            read: builtinRead,
            inputfun: function(prompt) {
                return new Promise((res) => {
                    if (typeof onInputCallback === 'function') {
                        onInputCallback(prompt, res);
                    } else if (typeof Swal !== 'undefined') {
                        Swal.fire({
                            title: '⌨️ ป้อนค่า input()',
                            html: prompt
                                ? `<div class="text-warning fw-bold font-mono mb-2">${escapeHtml(prompt)}</div><div class="text-subtle small">กรุณาพิมพ์ค่าตัวเลขหรือข้อความแล้วกด Enter</div>`
                                : '<div class="text-subtle small">กรุณาพิมพ์ค่าสำหรับโปรแกรม:</div>',
                            input: 'text',
                            inputAttributes: { autocapitalize: 'off', autocomplete: 'off', placeholder: 'พิมพ์ค่าที่นี่แล้วกด Enter...' },
                            showCancelButton: false,
                            confirmButtonText: '<i class="bi bi-check-lg me-1"></i>ส่งค่า (Enter)',
                            allowOutsideClick: false,
                            customClass: {
                                popup: 'cyber-card border-quiz',
                                title: 'text-white font-kanit',
                                input: 'form-control form-control-cyber text-center font-mono fs-5',
                                confirmButton: 'btn btn-quiz-glow px-4 fw-bold'
                            }
                        }).then((result) => {
                            const val = result.value !== undefined ? result.value : '';
                            outf((prompt || '') + val + '\n');
                            res(val);
                        });
                    } else {
                        const val = window.prompt(prompt || 'Input:') || '';
                        outf((prompt || '') + val + '\n');
                        res(val);
                    }
                });
            },
            inputfunTakesPrompt: true
        });

        (Sk.TurtleGraphics || (Sk.TurtleGraphics = {})).target = 'turtle-canvas';

        const myPromise = Sk.misceval.asyncToPromise(function() {
            return Sk.importMainWithBody("<stdin>", false, code, true);
        });

        myPromise.then(function(mod) {
            if (outputEl && !outputEl.textContent.trim()) {
                outputEl.textContent = '✅ โปรแกรมทำงานเสร็จสิ้น (ไม่มีข้อความแสดงผล)';
            }
            resolve(outputEl ? outputEl.textContent : '');
        }, function(err) {
            const rawStr = err ? err.toString() : 'Unknown error';
            const lineNum = parseSkulptLineNumberQ(err);
            const codeLines = code.split('\n');

            let friendlyMsg = '';
            if (lineNum && lineNum > 0) {
                const badLine = codeLines[lineNum - 1] || '';
                friendlyMsg = [
                    `❌ พบข้อผิดพลาดที่บรรทัดที่ ${lineNum}`,
                    ``,
                    `📍 โค้ดที่มีปัญหา:`,
                    `   ${badLine.trimEnd()}`,
                    `   ${'~'.repeat(Math.max(badLine.trimEnd().length, 1))}`,
                    ``,
                    `🔍 รายละเอียด: ${rawStr}`,
                    ``,
                    `💡 คำแนะนำ: ตรวจสอบไวยากรณ์ การย่อหน้า และชื่อตัวแปร`
                ].join('\n');

                // Highlight the error line in CodeMirror (taker/teacher view)
                if (qId) {
                    const editor = codeMirrorInstances[qId];
                    if (editor) {
                        if (editor._errorMark) editor._errorMark.clear();
                        editor._errorMark = editor.markText(
                            { line: lineNum - 1, ch: 0 },
                            { line: lineNum - 1, ch: codeLines[lineNum - 1]?.length || 0 },
                            { className: 'cm-error-line', title: rawStr }
                        );
                        editor.scrollIntoView({ line: lineNum - 1, ch: 0 }, 60);
                        editor.setCursor({ line: lineNum - 1, ch: 0 });
                    }
                }
            } else {
                friendlyMsg = `❌ ข้อผิดพลาด: ${rawStr}\n\n💡 คำแนะนำ: ตรวจสอบไวยากรณ์ การย่อหน้า และชื่อตัวแปร`;
            }

            if (outputEl) {
                outputEl.classList.add('has-error');
                const prevText = outputEl.textContent.trim();
                outputEl.textContent = (prevText && !prevText.includes('กำลังรัน'))
                    ? prevText + '\n' + friendlyMsg
                    : friendlyMsg;
                outputEl.scrollTop = outputEl.scrollHeight;
            }
            resolve({ error: rawStr, line: lineNum });
        });
    });
}

// ====================================================
// 🚨 Anti-Cheat Exam Lockdown Shield Controller
// ====================================================
const examLockdownState = {
    isActive: false,
    isLocked: false,
    violationCount: 0,
    teacherPin: '9999',
    history: []
};

function startExamLockdown(pin = '9999') {
    examLockdownState.isActive = true;
    examLockdownState.isLocked = false;
    examLockdownState.violationCount = 0;
    examLockdownState.teacherPin = String(pin || '9999').trim();

    // 1. Enter Fullscreen Mode
    try {
        if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
            document.documentElement.requestFullscreen().catch(() => {
                console.log('[Lockdown] Fullscreen request prevented by user interaction policy');
            });
        }
    } catch (e) {}

    // 2. Attach Anti-Cheat Event Listeners
    window.removeEventListener('blur', onLockdownWindowBlur);
    document.removeEventListener('visibilitychange', onLockdownVisibilityChange);
    document.removeEventListener('fullscreenchange', onLockdownFullscreenChange);
    window.removeEventListener('keydown', onLockdownKeyDown);

    window.addEventListener('blur', onLockdownWindowBlur);
    document.addEventListener('visibilitychange', onLockdownVisibilityChange);
    document.addEventListener('fullscreenchange', onLockdownFullscreenChange);
    window.addEventListener('keydown', onLockdownKeyDown);

    console.log('[Lockdown Shield] Active with PIN:', examLockdownState.teacherPin);
}

function stopExamLockdown() {
    examLockdownState.isActive = false;
    examLockdownState.isLocked = false;

    window.removeEventListener('blur', onLockdownWindowBlur);
    document.removeEventListener('visibilitychange', onLockdownVisibilityChange);
    document.removeEventListener('fullscreenchange', onLockdownFullscreenChange);
    window.removeEventListener('keydown', onLockdownKeyDown);

    const overlay = document.getElementById('lockdown-shield-overlay');
    if (overlay) overlay.classList.add('d-none');
}

function onLockdownWindowBlur() {
    if (!examLockdownState.isActive || examLockdownState.isLocked) return;
    // Debounce slightly in case user clicked prompt
    setTimeout(() => {
        if (!document.hasFocus() && examLockdownState.isActive && !examLockdownState.isLocked) {
            triggerLockdownScreen('ตรวจพบการคลิกออกนอกหน้าจอสอบ หรือเปิดแอปอื่นทับ (Window Blur)');
        }
    }, 200);
}

function onLockdownVisibilityChange() {
    if (!examLockdownState.isActive || examLockdownState.isLocked) return;
    if (document.hidden) {
        triggerLockdownScreen('ตรวจพบการสลับแท็บ หรือยุบหน้าต่างเบราว์เซอร์ (Tab Switched / Minimized)');
    }
}

function onLockdownFullscreenChange() {
    if (!examLockdownState.isActive || examLockdownState.isLocked) return;
    if (!document.fullscreenElement) {
        triggerLockdownScreen('ตรวจพบการออกจากโหมดเต็มจอ (Exited Fullscreen)');
    }
}

function onLockdownKeyDown(e) {
    if (!examLockdownState.isActive) return;
    // Block DevTools & inspection shortcuts
    if (e.key === 'F12' || 
        (e.ctrlKey && e.shiftKey && (e.key === 'I' || e.key === 'i' || e.key === 'C' || e.key === 'c' || e.key === 'J' || e.key === 'j')) ||
        (e.ctrlKey && (e.key === 'u' || e.key === 'U' || e.key === 's' || e.key === 'S' || e.key === 'p' || e.key === 'P'))) {
        e.preventDefault();
        e.stopPropagation();
        return false;
    }
}

function triggerLockdownScreen(reason) {
    if (!examLockdownState.isActive || examLockdownState.isLocked) return;
    examLockdownState.isLocked = true;
    examLockdownState.violationCount++;

    const nowStr = new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    examLockdownState.history.push({ reason, time: nowStr });

    console.warn(`[Lockdown Triggered] #${examLockdownState.violationCount}: ${reason}`);

    const overlay = document.getElementById('lockdown-shield-overlay');
    if (overlay) {
        overlay.classList.remove('d-none');
        const reasonEl = document.getElementById('lockdown-reason-text');
        if (reasonEl) reasonEl.textContent = reason;

        const timeEl = document.getElementById('lockdown-time-label');
        if (timeEl) timeEl.textContent = `${nowStr} น.`;

        const countEl = document.getElementById('lockdown-violation-count');
        if (countEl) countEl.textContent = `${examLockdownState.violationCount} ครั้ง`;

        const pinInput = document.getElementById('lockdown-teacher-pin');
        if (pinInput) {
            pinInput.value = '';
            pinInput.focus();
        }

        const errEl = document.getElementById('lockdown-pin-error');
        if (errEl) errEl.classList.add('d-none');
    }
}

function unlockExamByTeacherPin() {
    const pinInput = document.getElementById('lockdown-teacher-pin');
    const enteredPin = pinInput ? pinInput.value.trim() : '';
    const errEl = document.getElementById('lockdown-pin-error');

    // Accept teacher's configured PIN or universal master PIN '9999'
    const validPins = [examLockdownState.teacherPin, '9999'];
    if (validPins.includes(enteredPin)) {
        if (errEl) errEl.classList.add('d-none');
        examLockdownState.isLocked = false;

        const overlay = document.getElementById('lockdown-shield-overlay');
        if (overlay) overlay.classList.add('d-none');

        // Try re-entering fullscreen
        try {
            if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
                document.documentElement.requestFullscreen().catch(() => {});
            }
        } catch (e) {}

        if (typeof Swal !== 'undefined') {
            Swal.fire({
                icon: 'success',
                title: 'ปลดล็อกหน้าจอสำเร็จ! 🔓',
                text: 'คุณครูได้ปลดล็อกหน้าจอให้เรียบร้อยแล้ว สามารถทำข้อสอบต่อได้',
                timer: 2000,
                showConfirmButton: false,
                background: '#0f172a',
                color: '#fff'
            });
        }
    } else {
        if (errEl) errEl.classList.remove('d-none');
        if (pinInput) {
            pinInput.classList.add('is-invalid');
            setTimeout(() => pinInput.classList.remove('is-invalid'), 1000);
            pinInput.focus();
        }
    }
}

// Expose globals for HTML onclick handlers
window.getPythonExamPresetText = getPythonExamPresetText;
window.PYTHON_EXAM_PRESET_TEXT = PYTHON_EXAM_PRESET_TEXT;
window.openBatchImportModal = openBatchImportModal;
window.loadPythonPresetQuestions = loadPythonPresetQuestions;
window.executeBatchImport = executeBatchImport;
window.parseRawQuizText = parseRawQuizText;
window.openQuestionBankModal = openQuestionBankModal;
window.onQBSourceTypeChange = onQBSourceTypeChange;
window.renderQBQuestionsList = renderQBQuestionsList;
window.toggleQBQuestionSelection = toggleQBQuestionSelection;
window.toggleSelectAllQB = toggleSelectAllQB;
window.importSelectedQBQuestions = importSelectedQBQuestions;
window.resetTakerCode = resetTakerCode;
window.clearTakerOutput = clearTakerOutput;
window.runTakerPython = runTakerPython;
window.executePythonSkulpt = executePythonSkulpt;
window.startExamLockdown = startExamLockdown;
window.stopExamLockdown = stopExamLockdown;
window.triggerLockdownScreen = triggerLockdownScreen;
window.unlockExamByTeacherPin = unlockExamByTeacherPin;
window.openAiPromptModal = openAiPromptModal;
window.updateGeneratedAiPrompt = updateGeneratedAiPrompt;
window.copyAiPromptToClipboard = copyAiPromptToClipboard;

async function testTeacherAnswer(qId) {
    const q = (currentQuiz.questions || []).find(item => item.id === qId);
    if (!q) return;
    const testInput = document.getElementById(`test-input-${qId}`)?.value || '';
    const resultBox = document.getElementById(`test-result-${qId}`);
    if (!resultBox) return;

    if (!testInput.trim()) {
        resultBox.className = 'mt-2 small text-warning';
        resultBox.innerHTML = '<i class="bi bi-exclamation-circle me-1"></i>กรุณาพิมพ์ข้อความทดสอบ';
        resultBox.classList.remove('d-none');
        return;
    }

    resultBox.className = 'mt-2 small text-info';
    resultBox.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span>กำลังตรวจคำตอบ...';
    resultBox.classList.remove('d-none');

    if (window.GyverQuizEvaluator) {
        const res = await window.GyverQuizEvaluator.evaluateTextAnswer(testInput, q.correctAnswer || '', {
            questionTitle: q.title || 'คำถาม',
            minSimilarity: 0.70,
            useAI: true
        });

        if (res.isCorrect) {
            resultBox.className = 'mt-2 small text-success fw-bold';
            resultBox.innerHTML = `<i class="bi bi-check-circle-fill me-1"></i>ตรวจผ่าน! (${escapeHtml(res.reason)}) [วิธีตรวจ: ${res.method}]`;
        } else {
            resultBox.className = 'mt-2 small text-danger fw-bold';
            resultBox.innerHTML = `<i class="bi bi-x-circle-fill me-1"></i>ตรวจไม่ผ่าน (${escapeHtml(res.reason)})`;
        }
    }
}
window.testTeacherAnswer = testTeacherAnswer;
