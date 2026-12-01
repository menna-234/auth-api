// Sends email through Brevo SMTP (smtp-relay.brevo.com:587, STARTTLS).
// Uses only Node's built-in modules. Settings come from .env:
//   BREVO_SMTP_HOST, BREVO_SMTP_PORT, BREVO_SMTP_USER, BREVO_SMTP_PASS, MAIL_FROM
const net = require("net");
const tls = require("tls");
const crypto = require("crypto");

const TIMEOUT_MS = 20000;

function settings() {
    const host = process.env.BREVO_SMTP_HOST || "smtp-relay.brevo.com";
    const port = Number(process.env.BREVO_SMTP_PORT) || 587;
    const user = process.env.BREVO_SMTP_USER;
    const pass = process.env.BREVO_SMTP_PASS;
    const from = process.env.MAIL_FROM || "Athar Team <star@a-thar.systems>";
    if (!user || !pass) throw new Error("Email is not configured (BREVO_SMTP_USER / BREVO_SMTP_PASS missing in .env)");
    return { host, port, user, pass, from };
}

// Reads SMTP replies (handles multi-line "250-..." replies)
class SmtpConnection {
    constructor(socket) {
        this.attach(socket);
    }

    attach(socket) {
        this.socket = socket;
        this.buffer = "";
        this.waiting = null;
        socket.setTimeout(TIMEOUT_MS, () => socket.destroy(new Error("SMTP timeout")));
        socket.on("data", chunk => {
            this.buffer += chunk.toString("utf8");
            this.flush();
        });
        socket.on("error", err => {
            if (this.waiting) { const w = this.waiting; this.waiting = null; w.reject(err); }
            this.lastError = err;
        });
    }

    flush() {
        if (!this.waiting) return;
        const lines = this.buffer.split("\r\n");
        for (let i = 0; i < lines.length - 1; i++) {
            if (/^\d{3} /.test(lines[i])) {
                const reply = lines.slice(0, i + 1);
                this.buffer = lines.slice(i + 1).join("\r\n");
                const w = this.waiting; this.waiting = null;
                w.resolve({ code: Number(lines[i].slice(0, 3)), text: reply.join("\n") });
                return;
            }
        }
    }

    read() {
        if (this.lastError) return Promise.reject(this.lastError);
        return new Promise((resolve, reject) => {
            this.waiting = { resolve, reject };
            this.flush();
        });
    }

    async command(line, expected) {
        if (line !== null) this.socket.write(line + "\r\n");
        const reply = await this.read();
        if (!expected.includes(reply.code)) {
            const shown = line && line.startsWith("AUTH") ? "AUTH" : (line || "greeting");
            throw new Error(`SMTP ${shown} failed: ${reply.text}`);
        }
        return reply;
    }
}

function connectPlain(host, port) {
    return new Promise((resolve, reject) => {
        const socket = net.connect({ host, port }, () => resolve(socket));
        socket.once("error", reject);
    });
}

function upgradeToTls(socket, host) {
    return new Promise((resolve, reject) => {
        socket.removeAllListeners("data");
        socket.removeAllListeners("error");
        const secure = tls.connect({ socket, servername: host }, () => resolve(secure));
        secure.once("error", reject);
    });
}

// Opens an authenticated SMTP session, runs fn(conn), then closes it
async function withSmtp(fn) {
    const cfg = settings();
    const plain = await connectPlain(cfg.host, cfg.port);
    let conn = new SmtpConnection(plain);
    try {
        await conn.command(null, [220]);
        await conn.command("EHLO athar-api", [250]);
        await conn.command("STARTTLS", [220]);
        const secure = await upgradeToTls(plain, cfg.host);
        conn = new SmtpConnection(secure);
        await conn.command("EHLO athar-api", [250]);
        const auth = Buffer.from(`\0${cfg.user}\0${cfg.pass}`).toString("base64");
        await conn.command("AUTH PLAIN " + auth, [235]);
        const result = await fn(conn, cfg);
        await conn.command("QUIT", [221]).catch(() => {});
        return result;
    } finally {
        conn.socket.destroy();
        plain.destroy();
    }
}

// ---------- building the message ----------

const b64 = value => Buffer.from(value).toString("base64");
const wrap = text => text.replace(/.{1,76}/g, "$&\r\n");
const encodeHeader = text => /^[\x20-\x7e]*$/.test(text) ? text : `=?UTF-8?B?${b64(text)}?=`;

function emailAddress(value) {
    const match = /<([^>]+)>/.exec(value);
    return (match ? match[1] : value).trim();
}

function formatFrom(value) {
    const match = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(value);
    return match ? `${encodeHeader(match[1])} <${match[2]}>` : value;
}

function buildMessage({ from, to, subject, html, text, attachments = [] }) {
    const domain = emailAddress(from).split("@")[1] || "localhost";
    const boundary = "athar-" + crypto.randomBytes(12).toString("hex");
    const altBoundary = boundary + "-alt";
    const plain = text || html.replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

    const headers = [
        `From: ${formatFrom(from)}`,
        `To: ${to}`,
        `Subject: ${encodeHeader(subject)}`,
        `Date: ${new Date().toUTCString()}`,
        `Message-ID: <${crypto.randomUUID()}@${domain}>`,
        "MIME-Version: 1.0",
        `Content-Type: multipart/related; boundary="${boundary}"`
    ];

    const parts = [
        `--${boundary}`,
        `Content-Type: multipart/alternative; boundary="${altBoundary}"`,
        "",
        `--${altBoundary}`,
        "Content-Type: text/plain; charset=UTF-8",
        "Content-Transfer-Encoding: base64",
        "",
        wrap(b64(plain)),
        `--${altBoundary}`,
        "Content-Type: text/html; charset=UTF-8",
        "Content-Transfer-Encoding: base64",
        "",
        wrap(b64(html)),
        `--${altBoundary}--`
    ];

    for (const file of attachments) {
        parts.push(
            `--${boundary}`,
            `Content-Type: ${file.contentType || "application/octet-stream"}; name="${file.filename}"`,
            "Content-Transfer-Encoding: base64",
            `Content-Disposition: inline; filename="${file.filename}"`,
            ...(file.cid ? [`Content-ID: <${file.cid}>`] : []),
            "",
            wrap(file.content.toString("base64"))
        );
    }
    parts.push(`--${boundary}--`);

    // Base64 bodies never start a line with ".", so no dot-stuffing is needed
    return headers.join("\r\n") + "\r\n\r\n" + parts.join("\r\n") + "\r\n";
}

// sendMail({ to, subject, html, text?, attachments?: [{ filename, content: Buffer, contentType, cid }] })
async function sendMail({ to, subject, html, text, attachments }) {
    if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(to)) throw new Error("Invalid recipient email");
    return withSmtp(async (conn, cfg) => {
        await conn.command(`MAIL FROM:<${emailAddress(cfg.from)}>`, [250]);
        await conn.command(`RCPT TO:<${to}>`, [250, 251]);
        await conn.command("DATA", [354]);
        const message = buildMessage({ from: cfg.from, to, subject, html, text, attachments });
        const reply = await conn.command(message + ".", [250]);
        return { accepted: to, response: reply.text };
    });
}

// Logs in to Brevo without sending anything (used to check the settings)
async function verifyConnection() {
    return withSmtp(async () => true);
}

module.exports = { sendMail, verifyConnection };
