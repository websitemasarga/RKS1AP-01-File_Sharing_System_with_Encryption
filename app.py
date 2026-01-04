# app.py

import os
import io
import zipfile
import base64
from uuid import uuid4
from datetime import datetime

from flask import (
    Flask, request, jsonify, send_file, render_template,
    redirect, url_for, session, flash
)
from flask_cors import CORS
import pyzipper

from pymongo import MongoClient
from werkzeug.security import check_password_hash
from functools import wraps

# -------------------------------------------------------------------
# Konfigurasi Flask
# -------------------------------------------------------------------
app = Flask(
    __name__,
    static_folder="static",
    template_folder="template",
)

CORS(app, resources={r"/api/*": {"origins": "*"}})

# GANTI dengan secret key random yang kuat
app.secret_key = "GANTI_SECRET_KEY_RANDOM"

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
STORAGE_DIR = os.path.join(BASE_DIR, "storage")
os.makedirs(STORAGE_DIR, exist_ok=True)

# -------------------------------------------------------------------
# Koneksi MongoDB
# -------------------------------------------------------------------
# Ganti kalau kamu ubah user/password/DB di Mongo
MONGO_URI = "mongodb://webuser:minipbl123@localhost:27018/pbl_db?authSource=pbl_db"

client = MongoClient(MONGO_URI)
db = client["pbl_db"]
users_collection = db["users"]
inbox_collection = db["inbox"]  # pengganti INBOX in-memory


# =========================
# Helper: login_required
# =========================
def login_required(f):
    @wraps(f)
    def wrapper(*args, **kwargs):
        if "user_id" not in session:
            return redirect(url_for("login"))
        return f(*args, **kwargs)
    return wrapper


# =========================
# Fungsi helper Base64
# =========================
def b64_encode_bytes(data: bytes) -> str:
    """Encode bytes ke Base64 dan kembalikan string (utf-8)."""
    return base64.b64encode(data).decode("utf-8")


# =========================
# LOGIN / LOGOUT
# =========================
@app.route("/", methods=["GET"])
def index():
    if "user_id" in session:
        return redirect(url_for("dashboard"))
    return render_template("index.html")


@app.route("/login", methods=["GET", "POST"])
def login():
    if request.method == "POST":
        username = request.form.get("username", "").strip()
        password = request.form.get("password", "")

        user = users_collection.find_one({"username": username})
        if not user or not check_password_hash(user["password_hash"], password):
            flash("Username atau password salah", "error")
            return redirect(url_for("login"))

        session["user_id"] = str(user["_id"])
        session["username"] = user["username"]
        return redirect(url_for("dashboard"))

    if "user_id" in session:
        return redirect(url_for("dashboard"))

    return render_template("index.html")


@app.route("/logout")
def logout():
    session.clear()
    return redirect(url_for("login"))


# =========================
# Dashboard
# =========================
@app.route("/dashboard")
@login_required
def dashboard():
    return render_template("dashboard.html", username=session.get("username"))


# =========================
# Endpoint info metode
# =========================
@app.route("/api/encryption-key")
@login_required
def get_key():
    return jsonify({
        "method": "zip(aes, password-from-base64)",
        "description": (
            "Isi file di-encode Base64, lalu sebagian dari string Base64 "
            "dipakai sebagai password untuk ZIP terenkripsi AES. "
            "User mengunduh ZIP terenkripsi, lalu mengunggah ZIP ke endpoint "
            "decrypt; server akan mencari password yang cocok secara otomatis."
        )
    })


# =========================
# Kirim file (Base64 -> password ZIP -> buat ZIP terenkripsi)
# =========================
@app.route("/api/send", methods=["POST"])
@login_required
def send_file_api():
    file = request.files.get("file")
    from_user = session.get("username")  # dari session, bukan dari form
    to_user = request.form.get("to_user")
    note = request.form.get("note", "")

    if not file or not from_user or not to_user:
        return jsonify({"error": "invalid"}), 400

    original = file.filename
    raw = file.read()

    # 1) Buat string Base64 dari isi file
    b64_str = b64_encode_bytes(raw)

    # 2) Ambil sebagian Base64 sebagai password ZIP (misal 16 karakter)
    if len(b64_str) >= 16:
        zip_password = b64_str[:16]
    else:
        zip_password = b64_str  # kalau file sangat kecil, pakai apa adanya

    # 3) Buat ZIP terenkripsi pakai pyzipper (AES)
    file_id = str(uuid4())
    zip_filename = file_id + ".zip"
    zip_path = os.path.join(STORAGE_DIR, zip_filename)

    with pyzipper.AESZipFile(
        zip_path,
        "w",
        compression=pyzipper.ZIP_DEFLATED,
        encryption=pyzipper.WZ_AES,
    ) as zf:
        zf.setpassword(zip_password.encode("utf-8"))
        # simpan file dengan nama aslinya di dalam ZIP
        zf.writestr(original, raw)

    # 4) Simpan metadata di MongoDB
    inbox_collection.insert_one({
        "id": file_id,
        "from_user": from_user,
        "to_user": to_user,
        "note": note,
        "original_name": original,
        "zip_filename": zip_filename,
        "zip_password": zip_password,
        "created_at": datetime.utcnow(),
    })

    # 5) Password DIKIRIM balik ke pengirim (informasi saja)
    return jsonify({
        "message": "sent",
        "file_id": file_id,
        "zip_password": zip_password
    })


# =========================
# List file diterima (berdasarkan user yang login)
# =========================
@app.route("/api/received")
@login_required
def received():
    user = session.get("username")
    if not user:
        return jsonify({"error": "unauthorized"}), 401

    cursor = inbox_collection.find({"to_user": user}).sort("created_at", -1)

    result = []
    for it in cursor:
        result.append({
            "id": it["id"],
            "from_user": it["from_user"],
            "to_user": it["to_user"],
            "note": it.get("note", ""),
            "original_name": it["original_name"],
            "zip_filename": it["zip_filename"],
        })

    return jsonify(result)


# =========================
# Download: kirim ZIP terenkripsi apa adanya
# =========================
@app.route("/api/received/<fid>/download")
@login_required
def dl(fid):
    target = inbox_collection.find_one({"id": fid})
    if not target:
        return jsonify({"error": "not found"}), 404

    zip_filename = target["zip_filename"]
    zip_path = os.path.join(STORAGE_DIR, zip_filename)

    if not os.path.exists(zip_path):
        return jsonify({"error": "file not found"}), 404

    download_name = f"{target['original_name']}.zip"

    return send_file(
        zip_path,
        as_attachment=True,
        download_name=download_name
    )


# =========================
# Dekripsi: upload ZIP saja, server cari password yang cocok
# =========================
@app.route("/api/decrypt", methods=["POST"])
@login_required
def decrypt():
    up = request.files.get("file")

    if not up:
        return jsonify({"error": "missing file"}), 400

    zip_bytes = up.read()
    last_error = None

    # Ambil semua password dari MongoDB
    for it in inbox_collection.find({}, {"zip_password": 1}):
        pwd = it["zip_password"]
        try:
            bio = io.BytesIO(zip_bytes)
            with pyzipper.AESZipFile(bio, "r") as zf:
                zf.setpassword(pwd.encode("utf-8"))

                namelist = zf.namelist()
                if not namelist:
                    continue

                name = namelist[0]
                dec = zf.read(name)

            if not name:
                name = "decrypted_file"

            return send_file(
                io.BytesIO(dec),
                as_attachment=True,
                download_name=name
            )

        except RuntimeError as e:
            last_error = e
            continue
        except (zipfile.BadZipFile, pyzipper.BadZipFile) as e:
            last_error = e
            break

    if last_error:
        return jsonify({"error": "cannot decrypt with known keys"}), 400
    else:
        return jsonify({"error": "no keys available"}), 400


if __name__ == "__main__":
    app.run(debug=True)
