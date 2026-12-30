// Als Serveradmin in einer privaten, interaktiven Konsole des Containers game ausführen.
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { createHash, randomBytes, scryptSync } = require("node:crypto");
const { createInterface } = require("node:readline/promises");
const { Writable } = require("node:stream");

function issueCode(db, user, key) {
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type=? AND name=?").get("table", "password_resets"))
    throw Error("Bitte zuerst den aktualisierten Spielserver starten.");
  const code = randomBytes(16).toString("hex");
  const hash = createHash("sha256").update(code).digest("hex");
  const expires = Date.now() + 15 * 60_000;
  const result = db.prepare(`INSERT INTO password_resets (user_id, code_hash, expires_at)
    SELECT id, ?, ? FROM users WHERE id = ? AND username_key = ? AND salt = ?
    ON CONFLICT(user_id) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at`)
    .run(hash, expires, user.id, key, user.salt);
  if (result.changes !== 1) throw Error("Konto wurde zwischenzeitlich geändert.");
  console.log("Einmalcode für", user.username, code.match(/.{8}/g).join("-"));
  console.log("15 Minuten gültig. Nur dem geprüften Spieler privat mitteilen.");
}

// Role changes are available only in the trusted game container console.
function setAdmin(db, user, key, grant) {
  db.exec("BEGIN IMMEDIATE");
  try {
    if (!db.prepare("SELECT 1 FROM users WHERE id = ? AND username_key = ? AND salt = ?").get(user.id, key, user.salt))
      throw Error("Konto wurde zwischenzeitlich geändert.");
    const sql = grant
      ? "INSERT INTO password_admins(user_id) VALUES (?) ON CONFLICT(user_id) DO NOTHING"
      : "DELETE FROM password_admins WHERE user_id = ?";
    const changed = db.prepare(sql).run(user.id).changes;
    if (changed) {
      db.prepare("DELETE FROM password_resets WHERE user_id = ?").run(user.id);
      db.prepare("DELETE FROM sessions WHERE user_id = ?").run(user.id);
    }
    db.exec("COMMIT");
    console.log("Passwortverwaltung für", user.username, grant ? "aktiv." : "entzogen.");
    if (changed) console.log("Bitte neu anmelden.");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

async function reset() {
  const args = process.argv.slice(2);
  const issue = args[0] === "--code";
  const role = args[0] === "--admin" || args[0] === "--remove-admin";
  if (args.length !== (role ? 2 : issue ? 1 : 0))
    throw Error("Aufruf: node spieler-reset.cjs [--code | --admin NAME | --remove-admin NAME]");
  if (!process.stdin.isTTY || !process.stdout.isTTY)
    throw Error("Interaktive Konsole erforderlich. Bei docker compose exec die Option -T weglassen.");
  const file = fs.realpathSync(process.env.SHOOTER_ACCOUNTS_DB || "/app/data/users.sqlite");
  if (!fs.statSync(file).isFile()) throw Error("Kontodatenbank fehlt.");
  const db = new DatabaseSync(file);
  let hidden = false;
  const output = new Writable({
    write(chunk, enc, done) { if (!hidden) process.stdout.write(chunk); done(); }
  });
  const rl = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 });
  rl.on("SIGINT", () => { rl.close(); process.exitCode = 1; });
  try {
    db.exec("PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON");
    const name = (role ? args[1] : await rl.question("Exakter Spielername: ")).normalize("NFKC").trim();
    if (!/^[\p{L}\p{N}_.-]{3,24}$/u.test(name)) throw Error("Ungültiger Spielername.");
    const key = name.toLocaleLowerCase("de");
    const user = db.prepare("SELECT id, username, created_at, salt FROM users WHERE username_key = ?").get(key);
    if (!user) throw Error("Kein passendes Spielerkonto gefunden.");
    console.log("Konto:", user.username, "| ID:", user.id, "| Erstellt:", new Date(user.created_at).toISOString());
    const confirm = role ? (args[0] === "--admin" ? "ADMIN" : "ENTZIEHEN") : issue ? "CODE" : "RESET";
    if (await rl.question(`Nach Identitätsprüfung mit ${confirm} bestätigen: `) !== confirm)
      throw Error("Abgebrochen.");
    if (role) return setAdmin(db, user, key, args[0] === "--admin");
    if (issue) return issueCode(db, user, key);
    if (!process.stdin.isRaw) throw Error("Verdeckte Eingabe nicht möglich.");
    hidden = true;
    process.stdout.write("Neues Passwort (8–128 Zeichen, verdeckt): ");
    const pw = await rl.question("");
    process.stdout.write("\nPasswort wiederholen: ");
    const again = await rl.question("");
    console.log();
    if (pw !== again || pw.length < 8 || pw.length > 128)
      throw Error("Passwörter stimmen nicht überein oder Länge ungültig.");
    rl.close();
    const salt = randomBytes(16).toString("hex");
    const hash = scryptSync(pw, salt, 64, {N:32768, r:8, p:1, maxmem:67108864}).toString("hex");
    process.umask(0o077);
    const dir = fs.mkdtempSync(path.join(path.dirname(file), "backup-vor-reset-"));
    const backup = path.join(dir, "users.sqlite");
    db.prepare("VACUUM INTO ?").run(backup);
    console.log("Sicherung der Kontodatenbank:", backup);
    db.exec("BEGIN IMMEDIATE");
    let sessions;
    try {
      const result = db.prepare("UPDATE users SET salt = ?, password_hash = ? WHERE id = ? AND username_key = ? AND salt = ?")
        .run(salt, hash, user.id, key, user.salt);
      if (result.changes !== 1) throw Error("Konto wurde zwischenzeitlich geändert.");
      sessions = db.prepare("DELETE FROM sessions WHERE user_id = ?").run(user.id).changes;
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    console.log("Passwort geändert für", user.username, "| Ungültige Sitzungen:", sessions);
  } finally {
    rl.close();
    db.close();
  }
}
reset().catch(error => { console.error("Reset gestoppt:", error.message); process.exitCode = 1; });
