// static/app.js

document.addEventListener("DOMContentLoaded", () => {
  setupLoginPage();
  setupDashboardPage();
});

/* =========================
 * LOGIN PAGE
 * =========================
 */
function setupLoginPage() {
  const loginForm = document.getElementById("loginForm");
  if (!loginForm) return; // bukan di halaman login

  const togglePasswordBtn = document.getElementById("togglePassword");
  const passwordInput = document.getElementById("password");

  if (togglePasswordBtn && passwordInput) {
    togglePasswordBtn.addEventListener("click", () => {
      const type = passwordInput.getAttribute("type") === "password" ? "text" : "password";
      passwordInput.setAttribute("type", type);
    });
  }

  // Penting: JANGAN cegah submit. Biarkan browser POST ke /login.
  // Pastikan index.html punya:
  // <form id="loginForm" method="post" action="/login"> ... </form>
  // dan input:
  // <input name="username" ...>  <input name="password" ...>
}

/* =========================
 * DASHBOARD PAGE
 * =========================
 */
function setupDashboardPage() {
  const logoutBtn = document.getElementById("logoutBtn");
  const usernameDisplay = document.getElementById("usernameDisplay");

  // kalau elemen ini nggak ada, berarti bukan di halaman dashboard
  if (!usernameDisplay) return;

  // Username dikirim server via data-attribute pada dashboard.html
  const loggedInUser = usernameDisplay.dataset.username;

  if (!loggedInUser) {
    // belum login (session tidak ada), balikin ke login
    window.location.href = "/login";
    return;
  }

  // tampilkan username di UI
  usernameDisplay.textContent = loggedInUser;

  // Logout: cukup redirect ke /logout (backend yang clear session)
  if (logoutBtn) {
    logoutBtn.addEventListener("click", (e) => {
      e.preventDefault();
      window.location.href = "/logout";
    });
  }

  // ---- Elemen kirim file ----
  const uploadInput = document.getElementById("uploadInput");
  const uploadLabel = document.getElementById("uploadLabel");
  const sendFileBtn = document.getElementById("sendFileBtn");
  const sendStatus = document.getElementById("sendStatus");
  const receivedList = document.getElementById("receivedList");
  const encryptionKeyEl = document.getElementById("encryptionKey");

  let selectedFile = null;

  // klik area upload → buka file picker
  if (uploadLabel && uploadInput) {
    uploadLabel.addEventListener("click", () => {
      uploadInput.click();
    });

    uploadInput.addEventListener("change", (e) => {
      selectedFile = e.target.files[0] || null;

      const labelTitleEl = uploadLabel.querySelector(".upload-title");
      const labelSubtitleEl = uploadLabel.querySelector(".upload-subtitle");

      if (!labelTitleEl || !labelSubtitleEl) return;

      if (selectedFile) {
        labelTitleEl.textContent = selectedFile.name;
        labelSubtitleEl.innerHTML = "Click to change file";
      } else {
        labelTitleEl.textContent = "Click to upload file";
        labelSubtitleEl.innerHTML = "or drag and drop";
      }
    });
  }

  // kirim file ke backend
  if (sendFileBtn) {
    sendFileBtn.addEventListener("click", async () => {
      const sendToEl = document.getElementById("sendTo");
      const noteEl = document.getElementById("deliveryNote");
      const sendTo = sendToEl ? sendToEl.value.trim() : "";
      const note = noteEl ? noteEl.value.trim() : "";

      if (!selectedFile) {
        if (sendStatus) sendStatus.textContent = "Silakan pilih file terlebih dahulu.";
        return;
      }

      if (!sendTo) {
        if (sendStatus) sendStatus.textContent = "Isi username penerima.";
        return;
      }

      const fd = new FormData();
      fd.append("file", selectedFile);
      // from_user TIDAK dikirim; backend ambil dari session
      fd.append("to_user", sendTo);
      fd.append("note", note);

      try {
        const res = await fetch("/api/send", {
          method: "POST",
          body: fd,
        });

        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          if (sendStatus) sendStatus.textContent = "Gagal kirim: " + (err.error || `HTTP ${res.status}`);
          return;
        }

        const data = await res.json();
        const zipPassword = data.zip_password;

        if (sendStatus) {
          sendStatus.textContent =
            `File "${selectedFile.name}" terkirim ke ${sendTo}. ` +
            `Password internal: ${zipPassword}`;
        }

        // tampilkan password di panel Encryption Key (opsional)
        if (encryptionKeyEl) {
          encryptionKeyEl.textContent = zipPassword;
        }

        // reset form kirim
        selectedFile = null;
        if (uploadInput) uploadInput.value = "";
        if (sendToEl) sendToEl.value = "";
        if (noteEl) noteEl.value = "";

        const labelTitleEl = uploadLabel && uploadLabel.querySelector(".upload-title");
        const labelSubtitleEl = uploadLabel && uploadLabel.querySelector(".upload-subtitle");

        if (labelTitleEl && labelSubtitleEl) {
          labelTitleEl.textContent = "Click to upload file";
          labelSubtitleEl.innerHTML = "or drag and drop";
        }

        // kalau kirim ke diri sendiri, reload inbox
        if (sendTo === loggedInUser) {
          loadReceivedFiles();
        }
      } catch (e) {
        console.error(e);
        if (sendStatus) sendStatus.textContent = "Terjadi error jaringan.";
      }
    });
  }

  // ---- Fungsi untuk menambah item ke daftar inbox (link download zip) ----
  function addFileToReceivedList(name, from, note, id) {
    if (!receivedList) return;
    const item = document.createElement("div");
    item.className = "file-item";
    item.innerHTML = `
      <span class="icon">📄</span>
      <div class="file-meta">
        <div>
          <strong>${name}</strong>
          <a href="/api/received/${id}/download"
             class="download-link"
             style="margin-left:8px; font-size:12px;">
            [download zip]
          </a>
        </div>
        <div class="file-meta-sub">
          From: ${from}${note ? " • " + note : ""}
        </div>
      </div>
    `;
    receivedList.prepend(item);
  }

  // ---- Load inbox dari backend untuk user yang login ----
  async function loadReceivedFiles() {
    if (!receivedList) return;
    try {
      // TANPA query ?user=..., backend gunakan session
      const res = await fetch("/api/received");
      if (!res.ok) {
        console.error("Gagal load received:", res.status);
        return;
      }
      const data = await res.json(); // array dari backend
      receivedList.innerHTML = "";
      data.forEach((it) => {
        addFileToReceivedList(it.original_name, it.from_user, it.note, it.id);
      });
    } catch (e) {
      console.error(e);
    }
  }

  // panggil sekali saat halaman dashboard dibuka
  loadReceivedFiles();

  /* =========================
   * DECRYPT AREA
   * =========================
   */
  const decryptDropzone = document.getElementById("decryptDropzone");
  const decryptFileName = document.getElementById("decryptFileName");
  const decryptBtn = document.getElementById("decryptBtn");
  const decryptStatus = document.getElementById("decryptStatus");

  let decryptFile = null;

  if (decryptDropzone) {
    // cegah behavior default
    ["dragenter", "dragover", "dragleave", "drop"].forEach((eventName) => {
      decryptDropzone.addEventListener(eventName, (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
    });

    ["dragenter", "dragover"].forEach((eventName) => {
      decryptDropzone.addEventListener(eventName, () => {
        decryptDropzone.classList.add("dropzone-hover");
      });
    });

    ["dragleave", "drop"].forEach((eventName) => {
      decryptDropzone.addEventListener(eventName, () => {
        decryptDropzone.classList.remove("dropzone-hover");
      });
    });

    decryptDropzone.addEventListener("drop", (e) => {
      const dt = e.dataTransfer;
      const file = dt.files[0];
      if (file) {
        decryptFile = file;
        if (decryptFileName) decryptFileName.textContent = file.name;
      }
    });
  }

  if (decryptBtn) {
    decryptBtn.addEventListener("click", async () => {
      if (!decryptFile) {
        if (decryptStatus) {
          decryptStatus.textContent = "Tarik/drag file ZIP terenkripsi ke kotak di atas terlebih dahulu.";
        }
        return;
      }

      const fd = new FormData();
      fd.append("file", decryptFile);

      try {
        const res = await fetch("/api/decrypt", {
          method: "POST",
          body: fd,
        });

        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          if (decryptStatus) {
            decryptStatus.textContent = "Gagal decrypt: " + (err.error || `HTTP ${res.status}`);
          }
          return;
        }

        // Backend mengirim file biner (send_file)
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);

        const a = document.createElement("a");
        a.href = url;
        a.download = decryptFile.name.replace(/\.zip$/i, "") || "decrypted_file";
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);

        if (decryptStatus) {
          decryptStatus.textContent = 'File "' + decryptFile.name + '" berhasil didekripsi & diunduh.';
        }
      } catch (e) {
        console.error(e);
        if (decryptStatus) decryptStatus.textContent = "Terjadi error jaringan.";
      }
    });
  }
}
