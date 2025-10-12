import express from "express";
import cors from "cors";
import bodyParser from "body-parser";
import fetch from "node-fetch";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";

const app = express();
app.use(cors({ origin: (o, cb) => cb(null, true) })); // tighten later
app.use(bodyParser.json({ limit: "1mb" }));

// Optional shared secret header so only your Agent can call the bridge
const requireSecret = (req, res, next) => {
  const ok = !process.env.BRIDGE_SECRET || req.headers["x-bridge-secret"] === process.env.BRIDGE_SECRET;
  if (!ok) return res.status(401).json({ ok:false, error:"unauthorized" });
  next();
};

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false }
});

const ensurePerson = async (telegram_user_id, display_name) => {
  const { data, error } = await supabase
    .from("person")
    .upsert({ telegram_user_id, display_name }, { onConflict: "telegram_user_id" })
    .select().single();
  if (error) throw error;
  return data;
};

app.get("/", (req,res)=>res.json({ ok:true, service:"health-bridge" }));

app.post("/get_person", requireSecret, async (req, res) => {
  try {
    const { telegram_user_id } = req.body;
    const { data, error } = await supabase.from("person").select("*").eq("telegram_user_id", telegram_user_id).single();
    if (error && error.code !== "PGRST116") throw error; // not found is fine
    res.json({ ok: true, person: data ?? null });
  } catch (e) { res.status(500).json({ ok:false, error: e.message }); }
});

app.post("/upsert_person", requireSecret, async (req, res) => {
  try {
    const { telegram_user_id, display_name } = req.body;
    const person = await ensurePerson(telegram_user_id, display_name ?? null);
    res.json({ ok: true, person });
  } catch (e) { res.status(500).json({ ok:false, error: e.message }); }
});

app.post("/get_state", requireSecret, async (req, res) => {
  try {
    const { telegram_user_id } = req.body;
    const { data, error } = await supabase.from("conversation_state").select("*")
      .eq("telegram_user_id", telegram_user_id).single();
    if (error && error.code !== "PGRST116") throw error;
    res.json({ ok: true, state: data ?? null });
  } catch (e) { res.status(500).json({ ok:false, error: e.message }); }
});

app.post("/set_state", requireSecret, async (req, res) => {
  try {
    const { telegram_user_id, current_step, draft_data } = req.body;
    await ensurePerson(telegram_user_id);
    const { data, error } = await supabase
      .from("conversation_state")
      .upsert({ telegram_user_id, current_step, draft_data, updated_at: new Date().toISOString() },
              { onConflict: "telegram_user_id" })
      .select().single();
    if (error) throw error;
    res.json({ ok: true, state: data });
  } catch (e) { res.status(500).json({ ok:false, error: e.message }); }
});

app.post("/insert_daily_check", requireSecret, async (req, res) => {
  try {
    const schema = z.object({
      telegram_user_id: z.string(),
      bp_systolic: z.number().int().min(50).max(260),
      bp_diastolic: z.number().int().min(30).max(160),
      glucose_mgdl: z.number().int().min(40).max(600),
      sleep_hours: z.number().min(0).max(24),
      meals: z.string().max(500).optional(),
      notes: z.string().max(1000).optional()
    });
    const payload = schema.parse(req.body);
    const { data, error } = await supabase.from("daily_check").insert(payload).select().single();
    if (error) throw error;
    await supabase.from("conversation_state").delete().eq("telegram_user_id", payload.telegram_user_id);
    res.json({ ok: true, id: data.id });
  } catch (e) { res.status(400).json({ ok:false, error: e.message }); }
});

app.post("/telegram_send", requireSecret, async (req, res) => {
  try {
    const { chat_id, text } = req.body;
    const r = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id, text, parse_mode: "HTML" })
    });
    const data = await r.json();
    res.json({ ok: true, data });
  } catch (e) { res.status(500).json({ ok:false, error: e.message }); }
});

const port = process.env.PORT || 8080;
app.listen(port, () => console.log("health-bridge on " + port));
