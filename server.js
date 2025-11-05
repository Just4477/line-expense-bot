import express from "express";
import bodyParser from "body-parser";
import sqlite3 from "better-sqlite3";
import dotenv from "dotenv";
import fetch from "node-fetch";

dotenv.config();

const app = express();
app.use(bodyParser.json());

// ✅ สร้างฐานข้อมูล SQLite
const db = new sqlite3("transactions.db");
db.prepare(`
  CREATE TABLE IF NOT EXISTS transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    userId TEXT,
    type TEXT,
    amount INTEGER,
    note TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`).run();

// ✅ ฟังก์ชันตอบกลับ LINE
async function reply(replyToken, text) {
  const headers = {
    "Content-Type": "application/json",
    "Authorization": `Bearer ${process.env.LINE_CHANNEL_ACCESS_TOKEN}`,
  };

  const body = JSON.stringify({
    replyToken,
    messages: [{ type: "text", text }],
  });

  await fetch("https://api.line.me/v2/bot/message/reply", {
    method: "POST",
    headers,
    body,
  });
}

// ✅ ฟังก์ชันลบข้อมูล
function deleteTransaction(userId, type, amount) {
  if (type === "ทั้งหมด") {
    const info = db.prepare("DELETE FROM transactions WHERE userId = ?").run(userId);
    return { deleted: info.changes };
  } else {
    const info = db
      .prepare("DELETE FROM transactions WHERE userId = ? AND type = ? AND amount = ? LIMIT 1")
      .run(userId, type, amount);
    return { deleted: info.changes };
  }
}

// ✅ ฟังก์ชันจัดการข้อความ
async function handleMessage(event) {
  const text = event.message.text.trim();
  const userId = event.source.userId;

  // ✅ ลบข้อมูล
  if (text.startsWith("ลบ")) {
    if (text.includes("ลบทั้งหมด")) {
      const result = deleteTransaction(userId, "ทั้งหมด");
      await reply(event.replyToken, `✅ ลบข้อมูลทั้งหมดของคุณแล้ว (${result.deleted} รายการ)`);
      return;
    }

    const match = text.match(/ลบ(รายรับ|รายจ่าย)\s*(\d+)/);
    if (match) {
      const type = match[1];
      const amount = parseFloat(match[2]);
      const result = deleteTransaction(userId, type, amount);
      if (result.deleted > 0)
        await reply(event.replyToken, `✅ ลบ${type} ${amount} บาทแล้ว`);
      else
        await reply(event.replyToken, `⚠️ ไม่พบ${type} ${amount} บาท`);
      return;
    }
  }

  // ✅ บันทึกรายรับ/รายจ่าย
  const match = text.match(/(รายรับ|รายจ่าย)\s*(\d+)(?::(.+))?/);
  if (match) {
    const type = match[1];
    const amount = parseFloat(match[2]);
    const note = match[3] ? match[3].trim() : null;
    const signedAmount = type === "รายจ่าย" ? -Math.abs(amount) : amount;

    db.prepare("INSERT INTO transactions (userId, type, amount, note) VALUES (?, ?, ?, ?)")
      .run(userId, type, signedAmount, note);

    await reply(
      event.replyToken,
      `💾 บันทึก${type} ${amount} บาท ${note ? `(${note})` : ""} เรียบร้อยแล้ว`
    );
    return;
  }

  // ✅ รวมยอดทั้งหมด
  if (text.includes("รวม")) {
    const rows = db.prepare(`
      SELECT type, SUM(amount) AS total
      FROM transactions
      WHERE userId = ?
      GROUP BY type
    `).all(userId);

    if (rows.length === 0) {
      await reply(event.replyToken, "ยังไม่มีข้อมูลของคุณเลยครับ 😅");
      return;
    }

    const income = rows.find(r => r.type === "รายรับ")?.total || 0;
    const expense = Math.abs(rows.find(r => r.type === "รายจ่าย")?.total || 0);
    const balance = income - expense;

    await reply(
      event.replyToken,
      `💰 รายรับทั้งหมด: ${income} บาท\n💸 รายจ่ายทั้งหมด: ${expense} บาท\n📊 คงเหลือ: ${balance} บาท`
    );
    return;
  }

  // ✅ ดูยอดของวันนี้
  if (text.includes("วันนี้")) {
    const rows = db.prepare(`
      SELECT type, SUM(amount) AS total
      FROM transactions
      WHERE userId = ? AND DATE(created_at) = DATE('now', 'localtime')
      GROUP BY type
    `).all(userId);

    if (rows.length === 0) {
      await reply(event.replyToken, "วันนี้ยังไม่มีรายการของคุณครับ 🗓️");
      return;
    }

    const income = rows.find(r => r.type === "รายรับ")?.total || 0;
    const expense = Math.abs(rows.find(r => r.type === "รายจ่าย")?.total || 0);
    const balance = income - expense;

    await reply(
      event.replyToken,
      `📅 ยอดของวันนี้\nรายรับ: ${income} บาท\nรายจ่าย: ${expense} บาท\nคงเหลือ: ${balance} บาท`
    );
    return;
  }

  // ✅ ข้อความช่วยเหลือ
  await reply(
    event.replyToken,
    "พิมพ์ได้เช่น:\n• รายรับ 1000\n• รายจ่าย 50:ข้าว\n• รวม\n• วันนี้\n• ลบรายรับ 100\n• ลบทั้งหมด"
  );
}

// ✅ Webhook สำหรับ LINE
app.post("/webhook", async (req, res) => {
  try {
    const events = req.body.events;
    for (const event of events) {
      await handleMessage(event);
    }
    res.status(200).send("OK");
  } catch (err) {
    console.error("❌ Error:", err);
    res.status(500).send("Error");
  }
});

// ✅ หน้าหลักสำหรับเช็กสถานะบอท
app.get("/", (req, res) => {
  res.send("🚀 LINE Expense Bot is running!");
});

// ✅ เริ่มรันเซิร์ฟเวอร์
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`🚀 Server running on port ${PORT}`));
