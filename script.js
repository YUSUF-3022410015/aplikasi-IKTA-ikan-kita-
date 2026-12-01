// =============================================================================
// IKTA - Ikan Kita | Smart Fish Feeder Client Script
// Terintegrasi langsung dengan Supabase REST API & ESP32-C3 SuperMini
// =============================================================================

const SUPABASE_URL = "https://uwtemdqzyvehhpsprftx.supabase.co";
const SUPABASE_KEY = "sb_publishable_Czs3M892W2wGymaSYEcqeg_wPXWCYQR";
const SCHEDULE_API = `${SUPABASE_URL}/rest/v1/jadwal_pakan`;
const HISTORY_API = `${SUPABASE_URL}/rest/v1/riwayat_pakan`;

const HEADERS = {
  "apikey": SUPABASE_KEY,
  "Authorization": `Bearer ${SUPABASE_KEY}`,
  "Content-Type": "application/json",
  "Prefer": "return=representation"
};

// -----------------------------------------------------------------------------
// 1. STATE APLIKASI
// -----------------------------------------------------------------------------
let activeTab = "dashboard";
let isFeeding = false;
let currentHistoryFilter = "all";
let schedules = [];
let historyLogs = [];

// -----------------------------------------------------------------------------
// 2. UTILITAS FORMAT TANGGAL & WAKTU INDONESIA
// -----------------------------------------------------------------------------
const BULAN_ID = [
  "Januari", "Februari", "Maret", "April", "Mei", "Juni",
  "Juli", "Agustus", "September", "Oktober", "November", "Desember"
];
const BULAN_SHORT_ID = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
const HARI_ID = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];

function formatIndonesianDate(isoDateStr) {
  if (!isoDateStr) return "-";
  const parts = isoDateStr.split("-");
  if (parts.length < 3) return isoDateStr;
  const year = parseInt(parts[0], 10);
  const month = parseInt(parts[1], 10);
  const day = parseInt(parts[2], 10);
  return `${day} ${BULAN_ID[month - 1]} ${year}`;
}

function formatLogTimestamp(dateObj) {
  if (!dateObj || isNaN(dateObj.getTime())) return "-";
  const dd = String(dateObj.getDate()).padStart(2, "0");
  const mm = String(dateObj.getMonth() + 1).padStart(2, "0");
  const yyyy = dateObj.getFullYear();
  const hh = String(dateObj.getHours()).padStart(2, "0");
  const min = String(dateObj.getMinutes()).padStart(2, "0");
  const ss = String(dateObj.getSeconds()).padStart(2, "0");
  return `${dd}/${mm}/${yyyy}, ${hh}:${min}:${ss}`;
}

// -----------------------------------------------------------------------------
// 3. NAVIGASI TAB & SLIDING PILL INDICATOR
// -----------------------------------------------------------------------------
function updateNavIndicators() {
  const activeDesktopBtn = document.querySelector(`.desktop-nav-btn[data-tab="${activeTab}"]`);
  const desktopPill = document.getElementById("desktop-nav-pill");
  if (activeDesktopBtn && desktopPill && activeDesktopBtn.offsetWidth > 0) {
    desktopPill.style.width = `${activeDesktopBtn.offsetWidth}px`;
    desktopPill.style.transform = `translateX(${activeDesktopBtn.offsetLeft - 6}px)`;
  }

  const activeMobileBtn = document.querySelector(`.mobile-nav-btn[data-tab="${activeTab}"]`);
  const mobilePill = document.getElementById("mobile-nav-pill");
  if (activeMobileBtn && mobilePill && activeMobileBtn.offsetWidth > 0) {
    mobilePill.style.width = `${activeMobileBtn.offsetWidth}px`;
    mobilePill.style.transform = `translateX(${activeMobileBtn.offsetLeft - 6}px)`;
  }
}

function switchTab(tabName) {
  activeTab = tabName;

  document.querySelectorAll(".page-section").forEach((sec) => {
    if (sec.id === `page-${tabName}`) {
      sec.classList.remove("hidden");
      sec.querySelectorAll(".animate-stagger").forEach((el) => {
        el.style.animation = "none";
        el.offsetHeight;
        el.style.animation = "";
      });
    } else {
      sec.classList.add("hidden");
    }
  });

  document.querySelectorAll(".desktop-nav-btn").forEach((btn) => {
    if (btn.dataset.tab === tabName) {
      btn.classList.remove("text-teal-100", "hover:text-white", "font-semibold");
      btn.classList.add("text-ikta-800", "font-bold");
    } else {
      btn.classList.remove("text-ikta-800", "font-bold");
      btn.classList.add("text-teal-100", "hover:text-white", "font-semibold");
    }
  });

  document.querySelectorAll(".mobile-nav-btn").forEach((btn) => {
    if (btn.dataset.tab === tabName) {
      btn.classList.remove("text-slate-500", "font-semibold");
      btn.classList.add("text-ikta-800", "font-bold");
    } else {
      btn.classList.remove("text-ikta-800", "font-bold");
      btn.classList.add("text-slate-500", "font-semibold");
    }
  });

  updateNavIndicators();
}

window.addEventListener("resize", updateNavIndicators);

// -----------------------------------------------------------------------------
// 4. JAM REAL-TIME & HITUNG MUNDUR JADWAL
// -----------------------------------------------------------------------------
function computeNextScheduleOccurrence(sch, now) {
  const [year, month, day] = sch.tanggal_mulai.split("-").map(Number);
  const timeStr = sch.jam_pakan ? sch.jam_pakan.slice(0, 5) : "07:00";
  const [hour, minute] = timeStr.split(":").map(Number);
  const interval = sch.interval_hari && sch.interval_hari > 0 ? sch.interval_hari : 1;
  const stepMs = interval * 24 * 60 * 60 * 1000;

  let candidate = new Date(year, month - 1, day, hour, minute, 0);
  if (candidate <= now) {
    const diff = now.getTime() - candidate.getTime();
    const jumps = Math.floor(diff / stepMs) + 1;
    candidate = new Date(candidate.getTime() + jumps * stepMs);
  }
  return candidate;
}

function updateDashboardNextFeed() {
  const timeEl = document.getElementById("next-feed-time");
  const metaEl = document.getElementById("next-feed-meta");
  const countdownEl = document.getElementById("next-feed-countdown");

  if (!timeEl || !metaEl || !countdownEl) return;

  const activeSchedules = schedules.filter((s) => s.status_aktif);
  if (activeSchedules.length === 0) {
    timeEl.textContent = "--.--";
    metaEl.textContent = "Tidak ada jadwal aktif • Ketuk untuk mengatur";
    countdownEl.textContent = "Jadwal nonaktif";
    return;
  }

  const now = new Date();
  let nearest = null;
  let nearestDate = null;

  activeSchedules.forEach((sch) => {
    const nextDate = computeNextScheduleOccurrence(sch, now);
    if (!nearestDate || nextDate < nearestDate) {
      nearestDate = nextDate;
      nearest = sch;
    }
  });

  if (!nearest || !nearestDate) return;

  const rawTime = nearest.jam_pakan ? nearest.jam_pakan.slice(0, 5) : "07:00";
  const formattedTime = rawTime.replace(":", ".");
  const dateStr = `${nearestDate.getDate()} ${BULAN_ID[nearestDate.getMonth()]} ${nearestDate.getFullYear()}`;
  timeEl.textContent = formattedTime;
  metaEl.textContent = `${dateStr} • Setiap ${nearest.interval_hari} hari`;

  const diffMs = Math.max(0, nearestDate.getTime() - now.getTime());
  const totalMinutes = Math.floor(diffMs / 60000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const mins = totalMinutes % 60;

  if (days > 0) {
    countdownEl.textContent = `Dalam ${days} hari ${hours} jam`;
  } else if (hours > 0) {
    countdownEl.textContent = `Dalam ${hours} jam ${mins} mnt`;
  } else if (mins > 0) {
    countdownEl.textContent = `Dalam ${mins} menit lagi`;
  } else {
    countdownEl.textContent = "Waktunya pakan!";
  }
}

function startLiveClock() {
  const updateTick = () => {
    const now = new Date();
    const dayName = HARI_ID[now.getDay()];
    const dateLabel = `${dayName}, ${now.getDate()} ${BULAN_SHORT_ID[now.getMonth()]} ${now.getFullYear()}`;
    const hh = String(now.getHours()).padStart(2, "0");
    const mm = String(now.getMinutes()).padStart(2, "0");
    const ss = String(now.getSeconds()).padStart(2, "0");

    const dateEl = document.getElementById("live-date-text");
    const clockEl = document.getElementById("live-clock-text");
    if (dateEl) dateEl.textContent = dateLabel;
    if (clockEl) clockEl.textContent = `${hh}:${mm}:${ss} WIB`;

    updateDashboardNextFeed();
  };

  updateTick();
  setInterval(updateTick, 1000);
}

// -----------------------------------------------------------------------------
// 5. AKSI BERI PAKAN MANUAL (TERHUBUNG KE SUPABASE & ESP32-C3)
// -----------------------------------------------------------------------------
function createButtonRipple(event, button) {
  const rect = button.getBoundingClientRect();
  const size = Math.max(rect.width, rect.height);
  const x = (event.clientX || rect.left + rect.width / 2) - rect.left - size / 2;
  const y = (event.clientY || rect.top + rect.height / 2) - rect.top - size / 2;

  const circle = document.createElement("span");
  circle.className = "ripple-circle";
  circle.style.width = `${size}px`;
  circle.style.height = `${size}px`;
  circle.style.left = `${x}px`;
  circle.style.top = `${y}px`;
  button.appendChild(circle);
  setTimeout(() => circle.remove(), 700);
}

async function triggerManualFeed(event) {
  const btn = document.getElementById("btn-feed-now");
  if (event) createButtonRipple(event, btn);

  if (isFeeding) return;
  isFeeding = true;

  const contentEl = document.getElementById("feed-btn-content");
  const progressEl = document.getElementById("feed-progress-bar");

  btn.classList.add("cursor-wait");
  contentEl.innerHTML = `
    <div class="w-12 h-12 rounded-2xl bg-white/25 flex items-center justify-center">
      <svg class="w-6 h-6 text-white animate-spin" viewBox="0 0 24 24" fill="none">
        <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="3"></circle>
        <path class="opacity-90" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z"></path>
      </svg>
    </div>
    <div>
      <span class="block text-lg sm:text-xl font-extrabold tracking-tight">Memberi Pakan...</span>
      <span class="block text-xs text-teal-100 font-medium mt-0.5">Mengirim instruksi ke ESP32</span>
    </div>
  `;

  progressEl.style.transition = "width 2.5s cubic-bezier(0.22, 1, 0.36, 1)";
  progressEl.style.width = "100%";

  try {
    const res = await fetch(HISTORY_API, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({
        jenis: "manual",
        status: "diproses",
        catatan: "Pemberian pakan manual dari tombol web"
      })
    });

    if (!res.ok) throw new Error(`HTTP error ${res.status}`);

    setTimeout(async () => {
      await loadHistory();

      contentEl.innerHTML = `
        <div class="w-12 h-12 rounded-2xl bg-white text-ikta-700 flex items-center justify-center shadow-md scale-110 transition-transform">
          <i data-lucide="check" class="w-6 h-6 stroke-[3]"></i>
        </div>
        <div>
          <span class="block text-lg sm:text-xl font-extrabold tracking-tight">Pakan Diberikan!</span>
          <span class="block text-xs text-teal-50 font-medium mt-0.5">Servo telah berputar</span>
        </div>
      `;
      lucide.createIcons();
      showToast("Berhasil!", "Pakan ikan telah diberikan secara manual.", "success");

      setTimeout(() => {
        progressEl.style.transition = "none";
        progressEl.style.width = "0%";
        btn.classList.remove("cursor-wait");
        contentEl.innerHTML = `
          <div class="w-12 h-12 rounded-2xl bg-white/20 backdrop-blur-sm border border-white/25 flex items-center justify-center shadow-sm transition-transform duration-300 group-hover:scale-110">
            <i data-lucide="play" class="w-6 h-6 fill-white text-white ml-0.5"></i>
          </div>
          <div>
            <span class="block text-lg sm:text-xl font-extrabold tracking-tight">Beri Pakan Sekarang</span>
            <span class="block text-xs text-teal-100/90 font-medium mt-0.5">Ketuk untuk memberikan pakan instan</span>
          </div>
        `;
        lucide.createIcons();
        isFeeding = false;
      }, 1600);
    }, 2500);

  } catch (err) {
    console.error("Gagal memicu pakan manual:", err);
    progressEl.style.transition = "none";
    progressEl.style.width = "0%";
    btn.classList.remove("cursor-wait");
    contentEl.innerHTML = `
      <div class="w-12 h-12 rounded-2xl bg-white/20 backdrop-blur-sm border border-white/25 flex items-center justify-center shadow-sm transition-transform duration-300 group-hover:scale-110">
        <i data-lucide="play" class="w-6 h-6 fill-white text-white ml-0.5"></i>
      </div>
      <div>
        <span class="block text-lg sm:text-xl font-extrabold tracking-tight">Beri Pakan Sekarang</span>
        <span class="block text-xs text-teal-100/90 font-medium mt-0.5">Ketuk untuk memberikan pakan instan</span>
      </div>
    `;
    lucide.createIcons();
    isFeeding = false;
    showToast("Koneksi Gagal", "Tidak dapat mengirim instruksi pakan ke server.", "info");
  }
}

// -----------------------------------------------------------------------------
// 6. MANAJEMEN JADWAL (SUPABASE)
// -----------------------------------------------------------------------------
function adjustInterval(inputId, delta) {
  const input = document.getElementById(inputId);
  if (!input) return;
  const current = parseInt(input.value, 10) || 1;
  input.value = Math.min(60, Math.max(1, current + delta));
}

async function loadSchedules() {
  try {
    const res = await fetch(`${SCHEDULE_API}?select=*&order=id.asc`, { headers: HEADERS });
    if (!res.ok) throw new Error(`HTTP error ${res.status}`);
    schedules = await res.json();
    renderSchedules();
  } catch (err) {
    console.error("Gagal mengambil jadwal:", err);
  }
}

function renderSchedules() {
  const container = document.getElementById("schedule-list-container");
  if (!container) return;

  const countBadge = document.getElementById("active-schedule-count");
  const activeCount = schedules.filter((s) => s.status_aktif).length;

  if (countBadge) countBadge.textContent = `${activeCount} Aktif`;

  if (schedules.length === 0) {
    container.innerHTML = `
      <div class="bg-white rounded-3xl p-8 border border-slate-200/75 shadow-card text-center space-y-3">
        <div class="w-14 h-14 rounded-2xl bg-ikta-50 text-ikta-600 flex items-center justify-center mx-auto">
          <i data-lucide="calendar-off" class="w-7 h-7"></i>
        </div>
        <h3 class="text-base font-bold text-slate-900">Belum Ada Jadwal</h3>
        <p class="text-xs sm:text-sm text-slate-500 max-w-xs mx-auto">Tambahkan jadwal otomatis di formulir sebelah kiri agar ikan tetap terawat tepat waktu.</p>
      </div>
    `;
    lucide.createIcons();
    updateDashboardNextFeed();
    return;
  }

  container.innerHTML = schedules.map((sch) => {
    const timeDisplay = sch.jam_pakan ? sch.jam_pakan.slice(0, 5) : "07:00";
    return `
      <div id="card-sch-${sch.id}" class="bento-card bg-white rounded-3xl p-5 sm:p-6 border border-slate-200/75 shadow-card transition-all ${sch.status_aktif ? "" : "opacity-70 bg-slate-50/70"}">
        <div class="flex items-start justify-between gap-3">
          <div class="space-y-1">
            <div class="flex items-center gap-2">
              <span class="text-xs font-bold uppercase tracking-wider text-ikta-700">Daftar Jadwal</span>
            </div>
            <h3 class="text-lg sm:text-xl font-extrabold text-slate-900">Setiap ${sch.interval_hari} hari sekali</h3>
            <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs sm:text-sm text-slate-500 pt-1">
              <span class="inline-flex items-center gap-1.5">
                <i data-lucide="calendar" class="w-3.5 h-3.5 text-slate-400"></i>
                Mulai: <strong class="font-semibold text-slate-700">${formatIndonesianDate(sch.tanggal_mulai)}</strong>
              </span>
              <span class="inline-flex items-center gap-1.5 tabular-nums">
                <i data-lucide="clock" class="w-3.5 h-3.5 text-slate-400"></i>
                Jam: <strong class="font-semibold text-slate-700">${timeDisplay} WIB</strong>
              </span>
            </div>
          </div>

          <div class="flex flex-col items-end gap-2">
            <button type="button" role="switch" aria-checked="${sch.status_aktif}" onclick="toggleScheduleActive(${sch.id}, ${sch.status_aktif})" class="relative inline-flex h-7 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-300 ease-in-out focus:outline-none focus-visible:ring-2 focus-visible:ring-ikta-500 ${sch.status_aktif ? "bg-emerald-500" : "bg-slate-300"}">
              <span class="pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow-sm ring-0 transition duration-300 ease-in-out ${sch.status_aktif ? "translate-x-5" : "translate-x-0"}"></span>
            </button>
            <span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold ${sch.status_aktif ? "bg-emerald-50 text-emerald-700 border border-emerald-200/70" : "bg-slate-100 text-slate-500"}">
              ${sch.status_aktif ? "Aktif" : "Nonaktif"}
            </span>
          </div>
        </div>

        <div class="grid grid-cols-2 gap-3 mt-5 pt-4 border-t border-slate-100">
          <button type="button" onclick="openEditScheduleModal(${sch.id})" class="flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-xs sm:text-sm font-bold text-ikta-700 bg-ikta-50/70 hover:bg-ikta-100/80 border border-ikta-200/70 transition-all active:scale-95">
            <i data-lucide="square-pen" class="w-4 h-4"></i>
            <span>Edit</span>
          </button>

          <button type="button" onclick="confirmDeleteSchedule(${sch.id})" class="flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-xs sm:text-sm font-bold text-rose-600 bg-rose-50/70 hover:bg-rose-100/80 border border-rose-200/70 transition-all active:scale-95">
            <i data-lucide="trash-2" class="w-4 h-4"></i>
            <span>Hapus</span>
          </button>
        </div>
      </div>
    `;
  }).join("");

  lucide.createIcons();
  updateDashboardNextFeed();
}

async function handleAddSchedule(event) {
  event.preventDefault();
  const intervalDays = parseInt(document.getElementById("schedule-interval").value, 10) || 1;
  const startDate = document.getElementById("schedule-date").value;
  const time = document.getElementById("schedule-time").value;

  if (!startDate || !time) return;

  const formattedTime = time.length === 5 ? `${time}:00` : time;

  try {
    const res = await fetch(SCHEDULE_API, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({
        interval_hari: intervalDays,
        tanggal_mulai: startDate,
        jam_pakan: formattedTime,
        status_aktif: true
      })
    });

    if (!res.ok) throw new Error(`HTTP error ${res.status}`);

    await loadSchedules();
    showToast("Jadwal Disimpan", `Pakan otomatis setiap ${intervalDays} hari pada pukul ${time} WIB.`, "success");
  } catch (err) {
    console.error("Gagal menyimpan jadwal:", err);
    showToast("Gagal Simpan", "Terjadi kesalahan saat menyimpan jadwal.", "info");
  }
}

async function toggleScheduleActive(id, currentStatus) {
  try {
    const res = await fetch(`${SCHEDULE_API}?id=eq.${id}`, {
      method: "PATCH",
      headers: HEADERS,
      body: JSON.stringify({ status_aktif: !currentStatus })
    });

    if (!res.ok) throw new Error(`HTTP error ${res.status}`);

    await loadSchedules();
    showToast(
      !currentStatus ? "Jadwal Diaktifkan" : "Jadwal Dijeda",
      "Status jadwal berhasil diperbarui.",
      "info"
    );
  } catch (err) {
    console.error("Gagal update status jadwal:", err);
    showToast("Gagal", "Tidak dapat mengubah status jadwal.", "info");
  }
}

function openEditScheduleModal(id) {
  const target = schedules.find((s) => s.id === id);
  if (!target) return;

  document.getElementById("edit-schedule-id").value = target.id;
  document.getElementById("edit-schedule-interval").value = target.interval_hari;
  document.getElementById("edit-schedule-date").value = target.tanggal_mulai;
  document.getElementById("edit-schedule-time").value = target.jam_pakan ? target.jam_pakan.slice(0, 5) : "07:00";

  openModal("modal-edit-schedule");
}

async function handleSaveEditSchedule(event) {
  event.preventDefault();
  const id = document.getElementById("edit-schedule-id").value;
  const intervalDays = parseInt(document.getElementById("edit-schedule-interval").value, 10) || 1;
  const startDate = document.getElementById("edit-schedule-date").value;
  const time = document.getElementById("edit-schedule-time").value;

  const formattedTime = time.length === 5 ? `${time}:00` : time;

  try {
    const res = await fetch(`${SCHEDULE_API}?id=eq.${id}`, {
      method: "PATCH",
      headers: HEADERS,
      body: JSON.stringify({
        interval_hari: intervalDays,
        tanggal_mulai: startDate,
        jam_pakan: formattedTime
      })
    });

    if (!res.ok) throw new Error(`HTTP error ${res.status}`);

    closeModal("modal-edit-schedule");
    await loadSchedules();
    showToast("Perubahan Disimpan", "Jadwal pemberian pakan berhasil diperbarui.", "success");
  } catch (err) {
    console.error("Gagal memperbarui jadwal:", err);
    showToast("Gagal Update", "Terjadi kendala saat memperbarui jadwal.", "info");
  }
}

function confirmDeleteSchedule(id) {
  const target = schedules.find((s) => s.id === id);
  if (!target) return;

  document.getElementById("confirm-title").textContent = "Hapus Jadwal Ini?";
  document.getElementById("confirm-message").textContent = `Jadwal setiap ${target.interval_hari} hari pada ${target.jam_pakan ? target.jam_pakan.slice(0, 5) : ""} WIB akan dihapus permanen.`;

  const actionBtn = document.getElementById("confirm-action-btn");
  actionBtn.onclick = async () => {
    try {
      const res = await fetch(`${SCHEDULE_API}?id=eq.${id}`, {
        method: "DELETE",
        headers: HEADERS
      });
      if (!res.ok) throw new Error(`HTTP error ${res.status}`);

      closeModal("modal-confirm");
      await loadSchedules();
      showToast("Jadwal Dihapus", "Jadwal otomatis telah dihapus dari sistem.", "info");
    } catch (err) {
      console.error("Gagal menghapus jadwal:", err);
      showToast("Gagal Hapus", "Jadwal tidak dapat dihapus.", "info");
    }
  };

  openModal("modal-confirm");
}

// -----------------------------------------------------------------------------
// 7. MANAJEMEN RIWAYAT (SUPABASE)
// -----------------------------------------------------------------------------
async function loadHistory() {
  try {
    const res = await fetch(`${HISTORY_API}?select=*&order=waktu_mulai.desc,id.desc&limit=50`, { headers: HEADERS });
    if (!res.ok) throw new Error(`HTTP error ${res.status}`);
    historyLogs = await res.json();
    renderHistory();
    updateDashboardLastActivity();
  } catch (err) {
    console.error("Gagal memuat riwayat:", err);
  }
}

function updateDashboardLastActivity() {
  const textEl = document.getElementById("last-activity-text");
  const badgeEl = document.getElementById("last-activity-badge");
  if (!textEl || !badgeEl) return;

  if (historyLogs.length === 0) {
    textEl.textContent = "Belum ada catatan aktivitas";
    badgeEl.className = "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold bg-slate-100 text-slate-600 border border-slate-200/60 shrink-0";
    badgeEl.innerHTML = '<span class="w-1.5 h-1.5 rounded-full bg-slate-400"></span>Menunggu';
    return;
  }

  const latest = historyLogs[0];
  const dateObj = new Date(latest.waktu_mulai);
  const timeFormatted = formatLogTimestamp(dateObj);
  const typeLabel = latest.jenis === "manual" ? "Pemberian manual" : "Pemberian otomatis";
  textEl.textContent = `${typeLabel} • ${timeFormatted}`;

  if (latest.status === "berhasil") {
    badgeEl.className = "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200/60 shrink-0";
    badgeEl.innerHTML = '<span class="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>Selesai';
  } else if (latest.status === "diproses") {
    badgeEl.className = "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold bg-amber-50 text-amber-700 border border-amber-200/60 shrink-0";
    badgeEl.innerHTML = '<span class="w-1.5 h-1.5 rounded-full bg-amber-500 animate-ping"></span>Diproses';
  } else {
    badgeEl.className = "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold bg-rose-50 text-rose-700 border border-rose-200/60 shrink-0";
    badgeEl.innerHTML = '<span class="w-1.5 h-1.5 rounded-full bg-rose-500"></span>Gagal';
  }
}

function setHistoryFilter(filter) {
  currentHistoryFilter = filter;
  document.querySelectorAll(".history-filter-btn").forEach((btn) => {
    if (btn.dataset.filter === filter) {
      btn.className = "history-filter-btn px-4 py-2 rounded-xl text-xs sm:text-sm font-bold bg-ikta-700 text-white shadow-sm transition-all";
    } else {
      btn.className = "history-filter-btn px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold bg-white text-slate-600 hover:bg-slate-50 border border-slate-200/80 transition-all";
    }
  });
  renderHistory();
}

function renderHistory() {
  const container = document.getElementById("history-list-container");
  const clearBtn = document.getElementById("btn-clear-history");
  if (!container) return;

  const filtered = currentHistoryFilter === "all"
    ? historyLogs
    : historyLogs.filter((item) => (item.jenis || "").toLowerCase() === currentHistoryFilter);

  if (clearBtn) {
    if (historyLogs.length === 0) {
      clearBtn.classList.add("hidden");
    } else {
      clearBtn.classList.remove("hidden");
    }
  }

  if (filtered.length === 0) {
    container.innerHTML = `
      <div class="bg-white rounded-3xl p-10 border border-slate-200/75 shadow-card text-center space-y-3">
        <div class="w-16 h-16 rounded-3xl bg-slate-50 text-slate-400 flex items-center justify-center mx-auto">
          <i data-lucide="clipboard-list" class="w-8 h-8"></i>
        </div>
        <h3 class="text-base sm:text-lg font-bold text-slate-900">Belum Ada Catatan Aktivitas</h3>
        <p class="text-xs sm:text-sm text-slate-500 max-w-sm mx-auto">
          Catatan pemberian pakan manual maupun otomatis akan tersinkronisasi langsung dari ESP32.
        </p>
      </div>
    `;
    lucide.createIcons();
    return;
  }

  container.innerHTML = filtered.map((item) => {
    const dateObj = new Date(item.waktu_mulai);
    const timeFormatted = formatLogTimestamp(dateObj);
    const title = item.jenis === "manual" ? "Pemberian Pakan Manual" : "Pemberian Pakan Otomatis";
    const isSuccess = item.status === "berhasil";
    const isProcessing = item.status === "diproses";

    let statusBadge = "";
    if (isSuccess) {
      statusBadge = `
        <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200/60 shrink-0">
          <span class="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
          Selesai
        </span>
      `;
    } else if (isProcessing) {
      statusBadge = `
        <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-amber-50 text-amber-700 border border-amber-200/60 shrink-0">
          <span class="w-1.5 h-1.5 rounded-full bg-amber-500 animate-ping"></span>
          Diproses
        </span>
      `;
    } else {
      statusBadge = `
        <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-rose-50 text-rose-700 border border-rose-200/60 shrink-0">
          <span class="w-1.5 h-1.5 rounded-full bg-rose-500"></span>
          Gagal
        </span>
      `;
    }

    return `
      <div class="bento-card bg-white rounded-3xl p-4 sm:p-5 border border-slate-200/75 shadow-card flex items-center justify-between gap-4">
        <div class="flex items-center gap-3.5 sm:gap-4 min-w-0">
          <div class="w-11 h-11 sm:w-12 sm:h-12 rounded-2xl ${isSuccess ? "bg-emerald-50 border-emerald-100 text-emerald-600" : isProcessing ? "bg-amber-50 border-amber-100 text-amber-600" : "bg-rose-50 border-rose-100 text-rose-600"} border flex items-center justify-center shrink-0">
            <i data-lucide="${isSuccess ? "check-circle-2" : isProcessing ? "loader-2" : "alert-circle"}" class="w-5 h-5 sm:w-6 sm:h-6 ${isProcessing ? "animate-spin" : ""}"></i>
          </div>
          <div class="min-w-0">
            <h3 class="text-sm sm:text-base font-bold text-slate-900 truncate">${title}</h3>
            <p class="text-xs sm:text-sm text-slate-500 tabular-nums mt-0.5">${timeFormatted}</p>
            <div class="mt-1 inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-400">
              <span>Jenis:</span>
              <span class="px-2 py-0.5 rounded-md ${item.jenis === "manual" ? "bg-ikta-50 text-ikta-700" : "bg-sky-50 text-sky-700"}">
                ${item.jenis || "manual"}
              </span>
            </div>
          </div>
        </div>

        ${statusBadge}
      </div>
    `;
  }).join("");

  lucide.createIcons();
}

function openClearHistoryModal() {
  if (historyLogs.length === 0) {
    showToast("Riwayat Kosong", "Tidak ada catatan riwayat untuk dihapus.", "info");
    return;
  }

  document.getElementById("confirm-title").textContent = "Hapus Semua Riwayat?";
  document.getElementById("confirm-message").textContent = "Seluruh catatan aktivitas pemberian pakan akan dibersihkan secara permanen dari Supabase.";

  const actionBtn = document.getElementById("confirm-action-btn");
  actionBtn.onclick = async () => {
    try {
      const res = await fetch(`${HISTORY_API}?id=gt.0`, {
        method: "DELETE",
        headers: HEADERS
      });
      if (!res.ok) throw new Error(`HTTP error ${res.status}`);

      closeModal("modal-confirm");
      await loadHistory();
      showToast("Riwayat Dibersihkan", "Semua catatan aktivitas telah dihapus.", "info");
    } catch (err) {
      console.error("Gagal menghapus riwayat:", err);
      showToast("Gagal Hapus", "Tidak dapat menghapus riwayat dari database.", "info");
    }
  };

  openModal("modal-confirm");
}

// -----------------------------------------------------------------------------
// 8. MODAL & TOAST HELPERS
// -----------------------------------------------------------------------------
function openModal(modalId) {
  const modal = document.getElementById(modalId);
  if (!modal) return;
  modal.classList.remove("hidden");
  lucide.createIcons();
}

function closeModal(modalId) {
  const modal = document.getElementById(modalId);
  if (!modal) return;
  modal.classList.add("hidden");
}

function openDeviceModal() {
  openModal("modal-device");
}

function showToast(title, message, variant = "success") {
  const container = document.getElementById("toast-container");
  if (!container) return;

  const toast = document.createElement("div");
  const iconName = variant === "success" ? "check-circle-2" : "info";
  const iconBg = variant === "success" ? "bg-emerald-50 text-emerald-600" : "bg-ikta-50 text-ikta-700";

  toast.className = "toast-enter pointer-events-auto bg-white/95 backdrop-blur-md border border-slate-200/80 shadow-xl shadow-slate-900/10 rounded-2xl p-3.5 flex items-start gap-3";
  toast.innerHTML = `
    <div class="w-9 h-9 rounded-xl ${iconBg} flex items-center justify-center shrink-0 mt-0.5">
      <i data-lucide="${iconName}" class="w-5 h-5"></i>
    </div>
    <div class="flex-1 min-w-0">
      <p class="text-xs sm:text-sm font-extrabold text-slate-900">${title}</p>
      <p class="text-xs text-slate-500 mt-0.5 leading-relaxed">${message}</p>
    </div>
  `;

  container.appendChild(toast);
  lucide.createIcons();

  setTimeout(() => {
    toast.classList.remove("toast-enter");
    toast.classList.add("toast-exit");
    setTimeout(() => toast.remove(), 300);
  }, 3200);
}

// -----------------------------------------------------------------------------
// 9. INISIALISASI SAAT HALAMAN DIMUAT
// -----------------------------------------------------------------------------
window.addEventListener("DOMContentLoaded", () => {
  const scheduleDateInput = document.getElementById("schedule-date");
  if (scheduleDateInput) {
    const todayStr = new Date().toISOString().split("T")[0];
    scheduleDateInput.value = todayStr;
  }

  lucide.createIcons();
  startLiveClock();
  requestAnimationFrame(updateNavIndicators);

  loadSchedules();
  loadHistory();

  setInterval(loadHistory, 2500);
  setInterval(loadSchedules, 12000);
});
