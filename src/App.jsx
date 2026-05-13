import { useState, useMemo, useRef, useCallback, useEffect } from "react";

// ─── Your Google Drive Folder IDs (already created) ──────────────────────────
const DRIVE_FOLDERS = {
  root:     "1Pbash2IGUlj0RSXlPQySkhsiljvjHmHS",
  receipts: "1gVhO3K1pOLyK5N4R7_NtAx0UuIQOjSnm",
  exports:  "1DeKeRMgDgZ_S9UNZRqd73NSVefsYv4Vh",
  // Pre-created year/month folders — new ones are created on-demand by the upload function
  yearMonthCache: {
    "2026": "18_nbi9VAqui9_H46YDARoyPEqby3MS0b",
    "2026/04-April": "1zPpBEx2F-3EAltf4xHGI1ik2cylB00BK",
    "2026/05-May":   "1Tu8R1xnJlX-4FMYot1z-INtbHpD8o_HO",
  },
};

// ─── Helpers ──────────────────────────────────────────────────────────────────
const fmt    = (n) => `$${Number(n||0).toLocaleString("en-US",{minimumFractionDigits:0})}`;
const pct    = (a,b) => b ? Math.round((a/b)*100) : 0;
const today  = () => new Date().toISOString().split("T")[0];
const dSince = (d) => d ? Math.floor((new Date()-new Date(d))/86400000) : 0;
const dUntil = (d) => d ? Math.ceil((new Date(d)-new Date())/86400000) : null;
const slug   = (s) => s.replace(/[^a-z0-9]/gi,"-").toLowerCase().slice(0,40);
const mkToken = () => Math.random().toString(36).slice(2,10) + Math.random().toString(36).slice(2,6); // e.g. "a3f9b2c1kx4m"

const SPORT_ICONS = {Volleyball:"🏐","Flag Football":"🏈",Soccer:"⚽",Basketball:"🏀",Baseball:"⚾",Swimming:"🏊",Other:"🏅"};
const COLORS = ["#2563EB","#0891B2","#059669","#7C3AED","#DC2626","#D97706","#DB2777","#16A34A"];
const TAX_CATS = ["Facility / Venue","Equipment","Uniforms","Referee / Official Fees","Travel & Transport","Insurance","Admin & Software","Marketing","Other"];

// ─── Month name lookup ────────────────────────────────────────────────────────
const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];

// ─── Upload receipt — auto-creates Receipts/YYYY/MM-Month/ subfolders ─────────
async function uploadReceiptToDrive(file, expense) {
  const ext      = file.name.split(".").pop().toLowerCase();
  const filename = `${expense.date}_$${expense.amount}_${slug(expense.label)}.${ext}`;

  // Parse year and month from expense date (e.g. "2026-04-01")
  const [year, monthNum] = expense.date.split("-");
  const monthName  = MONTHS[parseInt(monthNum, 10) - 1];
  const monthLabel = `${monthNum}-${monthName}`;          // e.g. "04-April"
  const ymKey      = `${year}/${monthLabel}`;             // cache key

  // Convert file to base64
  const base64 = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload  = () => resolve(reader.result.split(",")[1]);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });

  // Build prompt: Claude will create missing folders then upload the file
  const knownYearId  = DRIVE_FOLDERS.yearMonthCache[year]      || null;
  const knownMonthId = DRIVE_FOLDERS.yearMonthCache[ymKey]     || null;

  const prompt = `You have Google Drive access. Upload a receipt file using this exact process:

STEP 1 — Find or create the YEAR folder:
${knownYearId
  ? `Year folder "${year}" already exists with ID: ${knownYearId} — skip creation.`
  : `Create a folder named "${year}" inside parent folder ID: ${DRIVE_FOLDERS.receipts}`
}

STEP 2 — Find or create the MONTH folder:
${knownMonthId
  ? `Month folder "${monthLabel}" already exists with ID: ${knownMonthId} — skip creation.`
  : `Create a folder named "${monthLabel}" inside the year folder from Step 1.`
}

STEP 3 — Upload the file:
- Filename: ${filename}
- MIME type: ${file.type || "image/jpeg"}
- Place it inside the month folder from Step 2
- Use the base64Content field with this data: ${base64}

STEP 4 — Respond ONLY with this JSON (fill in real IDs from the steps above):
{
  "success": true,
  "fileId": "<uploaded file ID>",
  "viewUrl": "<file view URL>",
  "yearFolderId": "<year folder ID>",
  "monthFolderId": "<month folder ID>",
  "folderPath": "PayTrack/Receipts/${year}/${monthLabel}"
}

If anything fails: {"success":false,"error":"<reason>"}`;

  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "claude-sonnet-4-20250514",
      max_tokens: 1000,
      mcp_servers: [{ type: "url", url: "https://drivemcp.googleapis.com/mcp/v1", name: "gdrive" }],
      messages: [{ role: "user", content: prompt }],
    }),
  });

  const data = await response.json();
  const text = data.content?.filter(b => b.type === "text").map(b => b.text).join("") || "";

  try {
    const match = text.match(/\{[\s\S]*?\}/);
    if (match) {
      const result = JSON.parse(match[0]);
      // Cache newly created folder IDs so future uploads in the same session skip creation
      if (result.yearFolderId)  DRIVE_FOLDERS.yearMonthCache[year]   = result.yearFolderId;
      if (result.monthFolderId) DRIVE_FOLDERS.yearMonthCache[ymKey]  = result.monthFolderId;
      return result;
    }
  } catch {}
  return { success: false, error: text || "Unknown error" };
}

// ─── Export CSV to Drive ──────────────────────────────────────────────────────
async function exportCSVToDrive(csvContent, filename) {
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "claude-sonnet-4-20250514",
      max_tokens: 500,
      mcp_servers: [{ type: "url", url: "https://drivemcp.googleapis.com/mcp/v1", name: "gdrive" }],
      messages: [{ role: "user", content: `Upload this CSV to Google Drive folder ID ${DRIVE_FOLDERS.exports} with filename "${filename}". Use the create_file tool with textContent. Set disableConversionToGoogleType to true so it stays as CSV. After uploading respond ONLY with JSON: {"fileId":"...","viewUrl":"...","success":true}\n\nCSV content:\n${csvContent}` }],
    }),
  });
  const data = await response.json();
  const text = data.content?.filter(b=>b.type==="text").map(b=>b.text).join("") || "";
  try {
    const match = text.match(/\{[\s\S]*\}/);
    if (match) return JSON.parse(match[0]);
  } catch {}
  return { success: false };
}

// ─── Seed Data — starts fresh, no sample data ────────────────────────────────
const SEED = {
  seasons: [{id:"s2026",label:"Spring 2026"}],
  activeSeason: "s2026",
  teams: [],
  players: [],
  payments: [],
  expenses: [],
  events: [],
  announcements: [],
  venues: [],
};

// ─── Zeffy Config — paste your Zeffy form URL here ───────────────────────────
// Go to Zeffy → your registration form → Share → copy the form URL
const ZEFFY_FORM_URL = "https://www.zeffy.com/en-US/ticketing/YOUR-FORM-ID-HERE";
const ORG_NAME       = "Play Manakoa";
const ORG_LOGO       = "/logo.png"; // served from public/

// ─── Detect if we're in parent portal mode (URL has ?player=TOKEN) ───────────
const PORTAL_TOKEN = new URLSearchParams(window.location.search).get("player");

// ─── Parent Portal ────────────────────────────────────────────────────────────
function ParentPortal({ token, allData, onUpdate }) {
  const player  = allData.players.find(p => p.token === token);
  const teamMap = {};
  allData.teams.forEach(t => { teamMap[t.id] = t; });
  const payMap  = {};
  allData.payments.forEach(p => { if(!payMap[p.playerId]) payMap[p.playerId]=[]; payMap[p.playerId].push(p); });

  const [portalTab, setPortalTab] = useState("home");
  const [emergencyForm, setEmergencyForm] = useState(player?.emergency || {name:"",phone:"",relation:"",medicalNotes:""});
  const [gearForm, setGearForm]   = useState(player?.gear || {jerseySize:"",shortSize:"",shoeSize:"",number:"",submitted:false});
  const [saved, setSaved]         = useState({emergency:false, gear:false});

  const upcoming = [...(allData.events||[])]
    .filter(e => e.teamId === player?.teamId && new Date(e.date) >= new Date())
    .sort((a, b) => new Date(a.date) - new Date(b.date))
    .slice(0, 6);

  // Announcements: pinned global + team-specific, newest first
  const announcements = [...(allData.announcements||[])]
    .filter(a => !a.teamId || a.teamId === player?.teamId)
    .sort((a,b) => {
      if (a.pinned && !b.pinned) return -1;
      if (!a.pinned && b.pinned) return 1;
      return new Date(b.date) - new Date(a.date);
    });

  const MONTHS_SHORT = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  const JERSEY_SIZES = ["YXS","YS","YM","YL","XS","S","M","L","XL","XXL","XXXL"];
  const SPORT_ICONS  = {Volleyball:"🏐","Flag Football":"🏈",Soccer:"⚽",Basketball:"🏀",Other:"🏅"};

  if (!player) {
    return (
      <div style={{ minHeight:"100vh", background:"#0B0E17", display:"flex", alignItems:"center", justifyContent:"center", fontFamily:"'DM Mono',monospace" }}>
        <div style={{ textAlign:"center", color:"#475569" }}>
          <div style={{ fontSize:48, marginBottom:16 }}>🔒</div>
          <div style={{ fontSize:18, fontWeight:700, color:"#E2E8F0", marginBottom:8 }}>Link not found</div>
          <div style={{ fontSize:13 }}>This link is invalid or has expired.<br/>Contact your coach for a new link.</div>
        </div>
      </div>
    );
  }

  const team     = teamMap[player.teamId];
  const payment  = payMap[player.id];
  const isPaid   = !!payment || player.waiver;
  const amountDue = team?.fee || 0;
  const deadline  = team?.deadline;
  const daysLeft  = deadline ? Math.ceil((new Date(deadline) - new Date()) / 86400000) : null;
  const zeffyUrl  = ZEFFY_FORM_URL.includes("YOUR-FORM-ID") ? "#"
    : `${ZEFFY_FORM_URL}?firstName=${encodeURIComponent(player.name.split(" ")[0])}&lastName=${encodeURIComponent(player.name.split(" ").slice(1).join(" "))}&amount=${amountDue}`;

  const saveEmergency = () => {
    if (!emergencyForm.name || !emergencyForm.phone) return;
    if (onUpdate) onUpdate(player.id, { emergency: emergencyForm });
    setSaved(s => ({...s, emergency:true}));
    setTimeout(() => setSaved(s => ({...s, emergency:false})), 3000);
  };

  const saveGear = () => {
    if (!gearForm.jerseySize) return;
    const updated = { ...gearForm, submitted: true };
    setGearForm(updated);
    if (onUpdate) onUpdate(player.id, { gear: updated });
    setSaved(s => ({...s, gear:true}));
    setTimeout(() => setSaved(s => ({...s, gear:false})), 3000);
  };

  const C = { bg:"#0B0E17", surf:"#111827", border:"#1E2535", text:"#E2E8F0", muted:"#475569", faint:"#1A2130", blue:"#2563EB", green:"#059669", red:"#DC2626" };
  const inp = { width:"100%", padding:"10px 14px", background:C.bg, border:`1.5px solid ${C.border}`, borderRadius:10, color:C.text, fontSize:13, outline:"none", fontFamily:"inherit" };
  const sel = { ...inp };
  const lbl = { fontSize:11, fontWeight:700, color:C.muted, marginBottom:5, display:"block", letterSpacing:"0.05em" };
  const tabBtn = (id) => ({
    border:"none", background: portalTab===id ? team?.color||C.blue : C.faint,
    color: portalTab===id ? "#fff" : C.muted,
    padding:"9px 0", fontSize:12, fontWeight:700, cursor:"pointer", fontFamily:"inherit",
    borderRadius:10, flex:1, transition:"all .15s",
  });

  // Completeness indicators for nav
  const emergencyDone = !!(player.emergency?.name && player.emergency?.phone);
  const gearDone      = !!player.gear?.submitted;

  return (
    <div style={{ minHeight:"100vh", background:C.bg, fontFamily:"'Inter','Segoe UI',sans-serif", color:C.text }}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=DM+Mono:wght@400;500&family=Syne:wght@700;800&display=swap');
        *{box-sizing:border-box;margin:0;padding:0}
        @keyframes fadeUp{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:translateY(0)}}
        .fade{animation:fadeUp .25s ease}
        @keyframes pulse{0%,100%{transform:scale(1)}50%{transform:scale(1.03)}}
        .pulse{animation:pulse 2s ease-in-out infinite}
        input:focus,select:focus,textarea:focus{border-color:#2563EB!important;outline:none}
        textarea{resize:vertical}
      `}</style>

      {/* Header */}
      <div style={{ background:C.surf, borderBottom:`1px solid ${C.border}`, padding:"14px 20px", display:"flex", alignItems:"center", gap:12 }}>
        <img src={ORG_LOGO} alt="Play Manakoa" style={{width:40,height:40,borderRadius:8,objectFit:"contain",background:"#1a1a2e",padding:3}}/>
        <div style={{ flex:1 }}>
          <div style={{ fontFamily:"'Syne',sans-serif", fontWeight:800, fontSize:15, color:"#F1F5F9" }}>{ORG_NAME}</div>
          <div style={{ fontSize:10, color:C.muted }}>PLAYER PORTAL</div>
        </div>
        <div style={{ textAlign:"right" }}>
          <div style={{ fontSize:12, fontWeight:700, color:"#E2E8F0" }}>{player.name}</div>
          <div style={{ fontSize:11, color:C.muted, display:"flex", alignItems:"center", gap:4 }}>
            <span style={{ width:6, height:6, borderRadius:"50%", background:team?.color, display:"inline-block" }}/>
            {team?.name}
          </div>
        </div>
      </div>

      {/* Tab nav */}
      <div style={{ background:C.surf, borderBottom:`1px solid ${C.border}`, padding:"10px 16px" }}>
        <div style={{ display:"flex", gap:6, maxWidth:520, margin:"0 auto" }}>
          {[
            {id:"home",     icon:"🏠", label:"Home"},
            {id:"emergency",icon: emergencyDone?"✅":"🚨", label:"Emergency"},
            {id:"schedule", icon:"📅", label:"Schedule"},
          ].map(t => (
            <button key={t.id} style={tabBtn(t.id)} onClick={() => setPortalTab(t.id)}>
              <div style={{ fontSize:16, marginBottom:2 }}>{t.icon}</div>
              <div style={{ fontSize:10 }}>{t.label}</div>
            </button>
          ))}
        </div>
      </div>

      <div style={{ maxWidth:520, margin:"0 auto", padding:"20px 16px 40px" }}>

        {/* ── HOME TAB ── */}
        {portalTab==="home" && (
          <div className="fade">
            {/* Announcements */}
            {announcements.length > 0 && (
              <div style={{ marginBottom:16 }}>
                {announcements.map(a => (
                  <div key={a.id} style={{ background:C.surf, border:`1px solid ${a.pinned?"#1e3a6e":C.border}`, borderLeft:`3px solid ${a.pinned?C.blue:(team?.color||C.blue)}`, borderRadius:14, padding:"14px 16px", marginBottom:10 }}>
                    <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", marginBottom:6 }}>
                      <div style={{ fontWeight:700, fontSize:13, color:"#E2E8F0" }}>
                        {a.pinned && <span style={{ fontSize:10, background:C.blue, color:"#fff", borderRadius:4, padding:"1px 6px", marginRight:6, fontWeight:700 }}>📌 PINNED</span>}
                        {a.title}
                      </div>
                      <span style={{ fontSize:10, color:C.muted, flexShrink:0, marginLeft:8 }}>{a.date}</span>
                    </div>
                    <div style={{ fontSize:12, color:"#94A3B8", lineHeight:1.7 }}>{a.body}</div>
                  </div>
                ))}
              </div>
            )}

            {/* Payment card */}
            <div style={{ background:C.surf, border:`1px solid ${C.border}`, borderRadius:18, overflow:"hidden", marginBottom:14 }}>
              <div style={{ height:5, background:team?.color||C.blue }}/>
              <div style={{ padding:22 }}>
                <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", marginBottom:20 }}>
                  <div>
                    <div style={{ fontSize:11, fontWeight:700, color:C.muted, letterSpacing:"0.08em", marginBottom:4 }}>REGISTRATION</div>
                    <div style={{ fontFamily:"'Syne',sans-serif", fontSize:13, fontWeight:700, color:"#F1F5F9" }}>{team?.sport} {SPORT_ICONS[team?.sport]||""}</div>
                    <div style={{ fontSize:12, color:C.muted, marginTop:2 }}>{team?.name}</div>
                  </div>
                  {isPaid ? (
                    <div style={{ background:"#052e16", border:"1px solid #14532d", borderRadius:12, padding:"10px 18px", textAlign:"center" }}>
                      <div style={{ fontSize:22 }}>✓</div>
                      <div style={{ fontSize:10, fontWeight:700, color:"#4ade80" }}>PAID</div>
                    </div>
                  ) : (
                    <div style={{ background:"#1c0a0a", border:"1px solid #7f1d1d", borderRadius:12, padding:"10px 18px", textAlign:"center" }} className="pulse">
                      <div style={{ fontFamily:"'Syne',sans-serif", fontSize:22, fontWeight:800, color:"#f87171" }}>${amountDue}</div>
                      <div style={{ fontSize:10, fontWeight:700, color:"#f87171" }}>DUE</div>
                    </div>
                  )}
                </div>

                {isPaid ? (
                  <div style={{ background:"#052e16", border:"1px solid #14532d", borderRadius:12, padding:16, fontSize:13 }}>
                    <div style={{ fontWeight:700, color:"#4ade80", marginBottom:8 }}>✓ Registration Complete</div>
                    {player.waiver
                      ? <div style={{ color:"#166534" }}>Scholarship / waiver on file. No payment required.</div>
                      : <div style={{ display:"flex", flexDirection:"column", gap:6 }}>
                          {[["Paid","$"+payment?.amount],["Date",payment?.date],["Method",payment?.method],...(payment?.zeffyRef?[["Ref",payment.zeffyRef]]:[])].map(([l,v])=>(
                            <div key={l} style={{ display:"flex", justifyContent:"space-between" }}><span style={{ color:"#166534" }}>{l}</span><span style={{ color:"#86efac", fontWeight:600 }}>{v}</span></div>
                          ))}
                        </div>
                    }
                  </div>
                ) : (
                  <div>
                    <div style={{ background:C.faint, borderRadius:10, padding:14, marginBottom:12, fontSize:13 }}>
                      <div style={{ display:"flex", justifyContent:"space-between", marginBottom:6 }}><span style={{ color:C.muted }}>Registration fee</span><span style={{ fontWeight:700 }}>${amountDue}</span></div>
                      <div style={{ display:"flex", justifyContent:"space-between", marginBottom:6 }}><span style={{ color:C.muted }}>Processing fees</span><span style={{ fontWeight:700, color:"#4ade80" }}>$0 (Zeffy)</span></div>
                      <div style={{ height:1, background:C.border, margin:"8px 0" }}/>
                      <div style={{ display:"flex", justifyContent:"space-between", fontWeight:700 }}><span>Total due</span><span style={{ color:"#f87171" }}>${amountDue}</span></div>
                    </div>
                    {deadline && <div style={{ background:daysLeft!==null&&daysLeft<7?"#1c0a0a":"#0c1a2e", border:`1px solid ${daysLeft!==null&&daysLeft<7?"#7f1d1d":"#1e3a6e"}`, borderRadius:10, padding:"10px 14px", marginBottom:12, fontSize:12, color:daysLeft!==null&&daysLeft<7?"#fca5a5":"#93c5fd" }}>
                      {daysLeft===null?`Due ${deadline}`:daysLeft<0?`${Math.abs(daysLeft)}d overdue`:daysLeft===0?"Due TODAY":`Due in ${daysLeft} days — ${deadline}`}
                    </div>}
                    {zeffyUrl==="#"
                      ? <div style={{ background:"#1a2d4a", border:"1px solid #1e3a6e", borderRadius:12, padding:18, textAlign:"center", fontSize:13, color:"#93c5fd" }}>Payment link coming soon — contact your coach</div>
                      : <a href={zeffyUrl} target="_blank" rel="noopener noreferrer" style={{ display:"block", textDecoration:"none" }}>
                          <div style={{ background:"linear-gradient(135deg,#1D4ED8,#2563EB)", borderRadius:12, padding:"16px 20px", textAlign:"center", boxShadow:"0 4px 20px rgba(37,99,235,.4)" }}>
                            <div style={{ fontFamily:"'Syne',sans-serif", fontWeight:800, fontSize:17, color:"#fff", marginBottom:3 }}>Pay ${amountDue} with Zeffy</div>
                            <div style={{ fontSize:11, color:"rgba(255,255,255,.7)" }}>Secure · No fees · Card, Apple Pay, Google Pay</div>
                          </div>
                        </a>
                    }
                    <div style={{ textAlign:"center", marginTop:8, fontSize:10, color:"#374151" }}>100% of your payment goes to {ORG_NAME}</div>
                  </div>
                )}
              </div>
            </div>

            {/* Checklist — nudge parents to complete forms */}
            <div style={{ background:C.surf, border:`1px solid ${C.border}`, borderRadius:14, padding:18, marginBottom:14 }}>
              <div style={{ fontSize:11, fontWeight:700, color:C.muted, marginBottom:12, letterSpacing:"0.06em" }}>SEASON CHECKLIST</div>
              {[
                { done:isPaid,        label:"Registration payment", action:()=>setPortalTab("home") },
                { done:emergencyDone, label:"Emergency contact info", action:()=>setPortalTab("emergency") },
              ].map((item,i) => (
                <div key={i} style={{ display:"flex", alignItems:"center", gap:12, padding:"9px 0", borderBottom:i<2?`1px solid ${C.border}`:"none", cursor:item.done?"default":"pointer" }} onClick={item.done?undefined:item.action}>
                  <div style={{ width:22, height:22, borderRadius:"50%", background:item.done?"#052e16":"#1c0a0a", border:`1.5px solid ${item.done?"#14532d":"#7f1d1d"}`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:12, flexShrink:0 }}>
                    {item.done ? <span style={{ color:"#4ade80" }}>✓</span> : <span style={{ color:"#f87171" }}>!</span>}
                  </div>
                  <span style={{ fontSize:13, color:item.done?"#4ade80":"#E2E8F0", flex:1 }}>{item.label}</span>
                  {!item.done && <span style={{ fontSize:11, color:C.blue }}>Complete →</span>}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ── EMERGENCY TAB ── */}
        {portalTab==="emergency" && (
          <div className="fade">
            <div style={{ fontFamily:"'Syne',sans-serif", fontSize:20, fontWeight:800, color:"#F1F5F9", marginBottom:4 }}>🚨 Emergency Contact</div>
            <div style={{ fontSize:12, color:C.muted, marginBottom:20, lineHeight:1.7 }}>
              This information is only visible to your coach. It will be available at all practices and tournaments in case of an emergency.
            </div>

            {emergencyDone && <div style={{ background:"#052e16", border:"1px solid #14532d", borderRadius:10, padding:"10px 14px", fontSize:12, color:"#4ade80", marginBottom:16 }}>✓ Emergency contact on file — you can update it any time below</div>}

            <div style={{ display:"flex", flexDirection:"column", gap:14 }}>
              <div>
                <label style={lbl}>Contact Name *</label>
                <input style={inp} placeholder="Jane Smith" value={emergencyForm.name} onChange={e=>setEmergencyForm(f=>({...f,name:e.target.value}))}/>
              </div>
              <div>
                <label style={lbl}>Phone Number *</label>
                <input style={inp} type="tel" placeholder="555-0100" value={emergencyForm.phone} onChange={e=>setEmergencyForm(f=>({...f,phone:e.target.value}))}/>
              </div>
              <div>
                <label style={lbl}>Relationship to Player</label>
                <select style={sel} value={emergencyForm.relation} onChange={e=>setEmergencyForm(f=>({...f,relation:e.target.value}))}>
                  <option value="">Select…</option>
                  {["Mother","Father","Guardian","Grandparent","Aunt/Uncle","Other"].map(r=><option key={r}>{r}</option>)}
                </select>
              </div>
              <div>
                <label style={lbl}>Medical Notes / Allergies</label>
                <textarea style={{ ...inp, minHeight:90 }} placeholder="e.g. EpiPen for bee allergy, asthma inhaler, no known allergies…" value={emergencyForm.medicalNotes} onChange={e=>setEmergencyForm(f=>({...f,medicalNotes:e.target.value}))}/>
              </div>
              <button
                style={{ background:saved.emergency?"#059669":team?.color||C.blue, color:"#fff", border:"none", borderRadius:12, padding:"14px", fontSize:14, fontWeight:700, cursor:"pointer", fontFamily:"inherit", opacity:(!emergencyForm.name||!emergencyForm.phone)?0.5:1 }}
                onClick={saveEmergency}
                disabled={!emergencyForm.name||!emergencyForm.phone}>
                {saved.emergency ? "✓ Saved!" : "Save Emergency Contact"}
              </button>
            </div>

            <div style={{ marginTop:16, padding:"12px 14px", background:C.faint, borderRadius:10, fontSize:11, color:C.muted, lineHeight:1.7 }}>
              🔒 Your information is private and only accessible to your coach. It is never shared with other parents or players.
            </div>
          </div>
        )}

        {/* ── GEAR TAB ── */}
        {portalTab==="gear" && (
          <div className="fade">
            <div style={{ fontFamily:"'Syne',sans-serif", fontSize:20, fontWeight:800, color:"#F1F5F9", marginBottom:4 }}>👕 Jersey & Gear Sizing</div>
            <div style={{ fontSize:12, color:C.muted, marginBottom:20, lineHeight:1.7 }}>
              Your coach orders all jerseys and gear. Please fill this out as soon as possible so your order can be placed on time.
            </div>

            {gearDone && <div style={{ background:"#052e16", border:"1px solid #14532d", borderRadius:10, padding:"10px 14px", fontSize:12, color:"#4ade80", marginBottom:16 }}>✓ Sizing submitted — contact your coach if you need to make changes</div>}

            <div style={{ display:"flex", flexDirection:"column", gap:14 }}>
              <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:12 }}>
                <div>
                  <label style={lbl}>Jersey Size *</label>
                  <select style={sel} value={gearForm.jerseySize} onChange={e=>setGearForm(f=>({...f,jerseySize:e.target.value}))}>
                    <option value="">Select…</option>
                    {JERSEY_SIZES.map(s=><option key={s}>{s}</option>)}
                  </select>
                </div>
                <div>
                  <label style={lbl}>Shorts Size</label>
                  <select style={sel} value={gearForm.shortSize} onChange={e=>setGearForm(f=>({...f,shortSize:e.target.value}))}>
                    <option value="">Select…</option>
                    {JERSEY_SIZES.map(s=><option key={s}>{s}</option>)}
                  </select>
                </div>
              </div>
              <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:12 }}>
                <div>
                  <label style={lbl}>Shoe Size (US)</label>
                  <input style={inp} placeholder="e.g. 9.5" value={gearForm.shoeSize} onChange={e=>setGearForm(f=>({...f,shoeSize:e.target.value}))}/>
                </div>
                <div>
                  <label style={lbl}>Preferred # (if any)</label>
                  <input style={inp} placeholder="e.g. 7" value={gearForm.number} onChange={e=>setGearForm(f=>({...f,number:e.target.value}))}/>
                </div>
              </div>

              {/* Size guide */}
              <div style={{ background:C.faint, borderRadius:10, padding:14 }}>
                <div style={{ fontSize:11, fontWeight:700, color:C.muted, marginBottom:8 }}>SIZE REFERENCE</div>
                <div style={{ display:"grid", gridTemplateColumns:"repeat(4,1fr)", gap:4, fontSize:11, textAlign:"center" }}>
                  {[["YXS","2-4"],["YS","6-8"],["YM","10-12"],["YL","14-16"],["XS","30-32\""],["S","34-36\""],["M","38-40\""],["L","42-44\""],["XL","46-48\""],["XXL","50-52\""]].map(([s,m])=>(
                    <div key={s} style={{ background:gearForm.jerseySize===s?"#1a2d4a":C.bg, border:`1px solid ${gearForm.jerseySize===s?C.blue:C.border}`, borderRadius:6, padding:"4px 2px", cursor:"pointer" }} onClick={()=>setGearForm(f=>({...f,jerseySize:s}))}>
                      <div style={{ fontWeight:700, color:gearForm.jerseySize===s?"#93c5fd":"#E2E8F0" }}>{s}</div>
                      <div style={{ color:C.muted, fontSize:9 }}>{m}</div>
                    </div>
                  ))}
                </div>
              </div>

              <button
                style={{ background:saved.gear?"#059669":team?.color||C.blue, color:"#fff", border:"none", borderRadius:12, padding:"14px", fontSize:14, fontWeight:700, cursor:"pointer", fontFamily:"inherit", opacity:!gearForm.jerseySize?0.5:1 }}
                onClick={saveGear}
                disabled={!gearForm.jerseySize}>
                {saved.gear ? "✓ Submitted!" : gearDone ? "Update Sizing" : "Submit Sizing"}
              </button>
            </div>
          </div>
        )}

        {/* ── SCHEDULE TAB ── */}
        {portalTab==="schedule" && (
          <div className="fade">
            <div style={{ fontFamily:"'Syne',sans-serif", fontSize:20, fontWeight:800, color:"#F1F5F9", marginBottom:16 }}>📅 {team?.name} Schedule</div>
            {upcoming.length === 0
              ? <div style={{ background:C.surf, border:`1px solid ${C.border}`, borderRadius:14, padding:32, textAlign:"center", color:C.muted }}>No upcoming events scheduled yet.</div>
              : upcoming.map(e => {
                  const d = new Date(e.date + "T00:00:00");
                  return (
                    <div key={e.id} style={{ background:C.surf, border:`1px solid ${C.border}`, borderLeft:`3px solid ${team?.color||C.blue}`, borderRadius:14, padding:"14px 16px", marginBottom:10, display:"flex", gap:14 }}>
                      <div style={{ background:C.faint, borderRadius:10, padding:"8px 12px", textAlign:"center", minWidth:50, flexShrink:0 }}>
                        <div style={{ fontSize:10, color:C.muted, fontWeight:700 }}>{MONTHS_SHORT[d.getMonth()]}</div>
                        <div style={{ fontFamily:"'Syne',sans-serif", fontSize:22, fontWeight:800, color:"#E2E8F0", lineHeight:1 }}>{d.getDate()}</div>
                      </div>
                      <div style={{ paddingTop:2 }}>
                        <div style={{ display:"flex", alignItems:"center", gap:6, marginBottom:4 }}>
                          <span style={{ padding:"2px 8px", borderRadius:99, fontSize:10, fontWeight:700, background:e.type==="Tournament"?"#3b0764":"#0c2444", color:e.type==="Tournament"?"#e9d5ff":"#93c5fd" }}>{e.type==="Tournament"?"🏆":"🏃"} {e.type}</span>
                        </div>
                        <div style={{ fontWeight:700, fontSize:13, color:"#E2E8F0" }}>{e.title}</div>
                        <div style={{ fontSize:12, color:C.muted, marginTop:3 }}>
                          {e.time && <span>🕐 {e.time}{e.endTime?`–${e.endTime}`:""} </span>}
                          {e.location && <span>📍 {e.location}</span>}
                        </div>
                        {e.notes && <div style={{ fontSize:11, color:"#374151", marginTop:3 }}>💬 {e.notes}</div>}
                      </div>
                    </div>
                  );
                })
            }
          </div>
        )}

        <div style={{ textAlign:"center", marginTop:24, fontSize:10, color:"#1E2535", lineHeight:1.8 }}>
          This is your private link — please don't share it.<br/>
          Questions? Contact your coach directly.
        </div>
      </div>
    </div>
  );
}

// ─── Admin PIN — change this to whatever you want ────────────────────────────
const ADMIN_PIN = "1234";

// ─── App ──────────────────────────────────────────────────────────────────────
export default function App() {
  // ── If URL has ?player=TOKEN, show parent portal with live data ──────────
  if (PORTAL_TOKEN) {
    return <PortalLoader token={PORTAL_TOKEN} />;
  }
  return <AdminGate><Dashboard /></AdminGate>;
}

// Loads live data from storage before showing the parent portal
function PortalLoader({ token }) {
  const [liveData, setLiveData] = useState(null);
  useEffect(() => {
    async function load() {
      try {
        const result = (() => { try { return { value: localStorage.getItem("paytrack_data") }; } catch(e) { return null; } })();
        setLiveData(result?.value ? JSON.parse(result.value) : SEED);
      } catch {
        setLiveData(SEED);
      }
    }
    load();
  }, []);

  const handleUpdate = useCallback(async (playerId, fields) => {
    setLiveData(prev => {
      if (!prev) return prev;
      const updated = {
        ...prev,
        players: prev.players.map(p => p.id === playerId ? { ...p, ...fields } : p)
      };
      // Persist immediately
      try { localStorage.setItem("paytrack_data", JSON.stringify(updated)); } catch(e) {}
      return updated;
    });
  }, []);

  if (!liveData) return (
    <div style={{ minHeight:"100vh", background:"#0B0E17", display:"flex", alignItems:"center", justifyContent:"center" }}>
      <div style={{ fontSize:14, color:"#475569", fontFamily:"monospace" }}>Loading…</div>
    </div>
  );
  return <ParentPortal token={token} allData={liveData} onUpdate={handleUpdate} />;
}

// ─── Admin PIN gate ───────────────────────────────────────────────────────────
function AdminGate({ children }) {
  const [unlocked, setUnlocked] = useState(() => sessionStorage.getItem("pt_admin") === ADMIN_PIN);
  const [entry, setEntry]       = useState("");
  const [shake, setShake]       = useState(false);

  const tryPin = () => {
    if (entry === ADMIN_PIN) {
      sessionStorage.setItem("pt_admin", ADMIN_PIN);
      setUnlocked(true);
    } else {
      setShake(true);
      setEntry("");
      setTimeout(() => setShake(false), 600);
    }
  };

  if (unlocked) return children;

  return (
    <div style={{ minHeight:"100vh", background:"#0B0E17", display:"flex", alignItems:"center", justifyContent:"center", fontFamily:"'DM Mono',monospace" }}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=DM+Mono:wght@400;500&family=Syne:wght@700;800&display=swap');
        @keyframes shake{0%,100%{transform:translateX(0)}20%,60%{transform:translateX(-8px)}40%,80%{transform:translateX(8px)}}
        .shake{animation:shake .4s ease}
        @keyframes fadeUp{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:translateY(0)}}
      `}</style>
      <div style={{ textAlign:"center", animation:"fadeUp .3s ease" }}>
        <img src={ORG_LOGO} alt="Play Manakoa" style={{width:110,height:110,objectFit:"contain",marginBottom:16,borderRadius:18,background:"#111827",padding:8,boxShadow:"0 4px 24px rgba(124,58,237,.3)"}}/>
        <div style={{ fontFamily:"'Syne',sans-serif", fontSize:22, fontWeight:800, color:"#F1F5F9", marginBottom:6 }}>Admin Access</div>
        <div style={{ fontSize:13, color:"#475569", marginBottom:32 }}>PayTrack · {ORG_NAME}</div>
        <div className={shake ? "shake" : ""} style={{ display:"flex", flexDirection:"column", alignItems:"center", gap:12 }}>
          <input
            type="password"
            placeholder="Enter PIN"
            value={entry}
            onChange={e => setEntry(e.target.value)}
            onKeyDown={e => e.key === "Enter" && tryPin()}
            autoFocus
            style={{ width:200, padding:"12px 16px", background:"#111827", border:`1.5px solid ${shake?"#DC2626":"#1E2535"}`, borderRadius:12, color:"#F1F5F9", fontSize:18, textAlign:"center", outline:"none", fontFamily:"inherit", letterSpacing:"0.2em" }}
          />
          <button
            onClick={tryPin}
            style={{ width:200, padding:"12px", background:"#2563EB", color:"#fff", border:"none", borderRadius:12, fontSize:14, fontWeight:700, cursor:"pointer", fontFamily:"inherit" }}>
            Unlock Dashboard
          </button>
          {shake && <div style={{ fontSize:12, color:"#f87171" }}>Incorrect PIN — try again</div>}
        </div>
        <div style={{ marginTop:40, fontSize:11, color:"#1E2535" }}>
          Parents: use your personal payment link sent by your coach.
        </div>
      </div>
    </div>
  );
}

// ─── Dashboard (the full admin app) ──────────────────────────────────────────
function Dashboard() {
  const [data, setData]           = useState(null);
  const [storageReady, setStorageReady] = useState(false);
  const [saveFlash, setSaveFlash] = useState(false);
  const [view, setView]           = useState("attention");
  const [modal, setModal]         = useState(null);
  const [form, setForm]           = useState({});
  const [toast, setToast]         = useState(null);
  const [uploading, setUploading] = useState({});
  const [exporting, setExporting] = useState(false);
  const [preview, setPreview]     = useState(null);
  const [expandNote, setExpandNote] = useState(null);
  const [copied, setCopied]       = useState(false);
  const [copiedToken, setCopiedToken] = useState(null);
  const [search, setSearch]       = useState("");
  const [fCat, setFCat]           = useState("all");
  const [fTeam, setFTeam]         = useState("all");
  const [schedTeam, setSchedTeam] = useState("all");
  const [schedType, setSchedType] = useState("all");
  const [calTeam, setCalTeam]     = useState("all");
  const [calMonth, setCalMonth]   = useState(() => { const n=new Date(); return `${n.getFullYear()}-${String(n.getMonth()+1).padStart(2,"0")}`; });
  const [selectedEvent, setSelectedEvent] = useState(null);
  const [openTeamId, setOpenTeamId] = useState(null);
  const fileRefs = useRef({});

  // ── Load from persistent storage on first mount ──────────────────────────
  useEffect(() => {
    async function loadData() {
      try {
        const result = (() => { try { return { value: localStorage.getItem("paytrack_data") }; } catch(e) { return null; } })();
        if (result?.value) {
          const parsed = JSON.parse(result.value);
          setData({ ...SEED, ...parsed });
        } else {
          setData(SEED);
        }
      } catch {
        setData(SEED);
      }
      setStorageReady(true);
    }
    loadData();
  }, []);

  // ── Save to persistent storage whenever data changes ─────────────────────
  useEffect(() => {
    if (!storageReady || !data) return;
    try {
      localStorage.setItem("paytrack_data", JSON.stringify(data));
      setSaveFlash(true);
      setTimeout(() => setSaveFlash(false), 1500);
    } catch (e) {
      console.error("Storage save failed:", e);
    }
  }, [data, storageReady]);

  const season = data?.activeSeason || "s2026";

  const toast$ = (msg, type="success") => { setToast({msg,type}); setTimeout(()=>setToast(null),3500); };

  // ── Derived (safe when data is null) ──────────────────────────────────────
  const payMap  = useMemo(()=>{
    const m={};
    (data?.payments||[]).forEach(p=>{
      if(!m[p.playerId]) m[p.playerId]=[];
      m[p.playerId].push(p);
    });
    return m;
  },[data?.payments]);

  // Helper: get total paid for a player
  const totalPaid = (playerId) => (payMap[playerId]||[]).reduce((s,p)=>s+Number(p.amount),0);
  // Helper: is fully paid
  const isPaidFull = (playerId, fee) => totalPaid(playerId) >= (fee||0);
  // Helper: is partially paid
  const isPartial = (playerId, fee) => totalPaid(playerId) > 0 && totalPaid(playerId) < (fee||0);
  const teamMap = useMemo(()=>{ const m={}; (data?.teams||[]).forEach(t=>{m[t.id]=t;}); return m; },[data?.teams]);
  const sTeams  = useMemo(()=>(data?.teams||[]).filter(t=>t.seasonId===season),[data?.teams,season]);
  const sPlayers= useMemo(()=>(data?.players||[]).filter(p=>teamMap[p.teamId]?.seasonId===season),[data?.players,teamMap,season]);

  const attention = useMemo(()=>
    sPlayers.filter(p=>!payMap[p.id]?.[0]&&!p.waiver)
      .map(p=>({...p,team:teamMap[p.teamId],daysOn:dSince(p.addedDate),daysLeft:dUntil(teamMap[p.teamId]?.deadline)}))
      .sort((a,b)=>b.daysOn-a.daysOn),
  [sPlayers,payMap,teamMap]);

  const tStats = useMemo(()=>sTeams.map(t=>{
    const pl=sPlayers.filter(p=>p.teamId===t.id);
    const paid=pl.filter(p=>payMap[p.id]?.[0]);
    const waivers=pl.filter(p=>p.waiver);
    const unpaid=pl.filter(p=>!payMap[p.id]?.[0]&&!p.waiver);
    const collected=paid.reduce((s,p)=>s+Number(payMap[p.id]?.[0]?.amount||0),0);
    const expected=pl.filter(p=>!p.waiver).length*t.fee;
    const expenses=(data?.expenses||[]).filter(e=>e.teamId===t.id).reduce((s,e)=>s+Number(e.amount),0);
    return{...t,pl,paid,waivers,unpaid,collected,expected,expenses,net:collected-expenses,pct:pct(collected,expected),daysLeft:dUntil(t.deadline)};
  }),[sTeams,sPlayers,payMap,data?.expenses]);

  const gStats = useMemo(()=>{
    const collected=tStats.reduce((s,t)=>s+t.collected,0);
    const expected=tStats.reduce((s,t)=>s+t.expected,0);
    const totalExp=(data?.expenses||[]).reduce((s,e)=>s+Number(e.amount),0);
    return{collected,expected,remaining:expected-collected,totalExp,net:collected-totalExp,pct:pct(collected,expected),unpaid:attention.length};
  },[tStats,data?.expenses,attention]);

  const filteredExp = useMemo(()=>
    [...(data?.expenses||[])]
      .filter(e=>{
        if(fCat!=="all"&&e.category!==fCat) return false;
        if(fTeam!=="all"&&(fTeam==="none"?e.teamId!=null:e.teamId!==Number(fTeam))) return false;
        if(search&&!e.label.toLowerCase().includes(search.toLowerCase())) return false;
        return true;
      })
      .sort((a,b)=>new Date(b.date)-new Date(a.date)),
  [data?.expenses,fCat,fTeam,search]);

  const catTotals = useMemo(()=>{
    const m={};
    (data?.expenses||[]).forEach(e=>{if(!m[e.category])m[e.category]=0; m[e.category]+=Number(e.amount);});
    return Object.entries(m).sort((a,b)=>b[1]-a[1]);
  },[data?.expenses]);

  const filteredEvts = useMemo(()=>
    [...(data?.events||[])]
      .filter(e=>{
        if(teamMap[e.teamId]?.seasonId!==season) return false;
        if(schedTeam!=="all"&&e.teamId!==Number(schedTeam)) return false;
        if(schedType!=="all"&&e.type!==schedType) return false;
        return true;
      })
      .sort((a,b)=>new Date(a.date)-new Date(b.date)),
  [data?.events,teamMap,season,schedTeam,schedType]);

  const upcoming = useMemo(()=>{
    const cut=new Date(); cut.setDate(cut.getDate()+30);
    return [...(data?.events||[])].filter(e=>{const d=new Date(e.date);return d>=new Date()&&d<=cut;}).sort((a,b)=>new Date(a.date)-new Date(b.date)).slice(0,6);
  },[data?.events]);

  // ── Receipt Upload ─────────────────────────────────────────────────────────
  const handleReceiptFile = useCallback(async (expenseId, file) => {
    if (!file) return;
    const expense = data?.expenses?.find(e=>e.id===expenseId);
    if (!expense) return;
    setUploading(u=>({...u,[expenseId]:true}));
    toast$("Uploading to Google Drive…", "info");
    try {
      const result = await uploadReceiptToDrive(file, expense);
      if (result.success) {
        setData(prev=>({...prev,expenses:prev.expenses.map(e=>e.id===expenseId?{...e,driveFileId:result.fileId,driveUrl:result.viewUrl,receiptName:file.name,drivePath:result.folderPath||"PayTrack/Receipts"}:e)}));
        toast$(`Receipt saved → ${result.folderPath || "PayTrack/Receipts"} ✓`);
      } else {
        toast$("Upload failed: "+(result.error||"Unknown error"), "error");
      }
    } catch(err) {
      toast$("Upload error: "+err.message, "error");
    } finally {
      setUploading(u=>({...u,[expenseId]:false}));
    }
  },[data?.expenses]);

  // ── Reminder tab state (must be top-level, not inside view render) ─────────
  const [reminderType, setReminderType] = useState("friendly");
  const [reminderTeam, setReminderTeam] = useState("all");
  const [reminderPreview, setReminderPreview] = useState(null);
  const [copiedAll, setCopiedAll] = useState(false);
  const [evtReminder, setEvtReminder] = useState(null);

  // ── Show loading screen while storage initializes ────────────────────────
  if (!data) {
    return (
      <div style={{ minHeight:"100vh", background:"#0B0E17", display:"flex", alignItems:"center", justifyContent:"center", fontFamily:"'DM Mono',monospace" }}>
        <div style={{ textAlign:"center" }}>
          <div style={{ fontSize:32, marginBottom:16, animation:"spin 1s linear infinite", display:"inline-block" }}>⟳</div>
          <div style={{ fontSize:14, color:"#475569" }}>Loading your data…</div>
        </div>
      </div>
    );
  }


  // ── Tax CSV Export ─────────────────────────────────────────────────────────
  const exportTaxCSV = async () => {
    const rows = [
      ["Date","Description","Category","Team","Amount","Receipt (Google Drive)"],
      ...[...data.expenses].sort((a,b)=>new Date(a.date)-new Date(b.date)).map(e=>[
        e.date,
        `"${e.label}"`,
        e.category,
        e.teamId?(teamMap[e.teamId]?.name||""):"General",
        e.amount,
        e.driveUrl||"",
      ]),
      ["","TOTAL","","",data.expenses.reduce((s,e)=>s+Number(e.amount),0),""],
    ];
    const csv = rows.map(r=>r.join(",")).join("\n");
    const filename = `PayTrack_Expenses_${today()}.csv`;

    // Download locally first
    const blob = new Blob([csv],{type:"text/csv"});
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href=url; a.download=filename; a.click();
    URL.revokeObjectURL(url);

    // Also save to Drive
    setExporting(true);
    toast$("Saving to Google Drive…", "info");
    try {
      const result = await exportCSVToDrive(csv, filename);
      if (result.success) {
        toast$("CSV saved to PayTrack/Exports in Drive ✓");
      } else {
        toast$("Local download done. Drive save failed — check connection.", "error");
      }
    } catch {
      toast$("Downloaded locally. Drive save skipped.");
    } finally { setExporting(false); }
  };

  // ── Actions ────────────────────────────────────────────────────────────────
  const addExpense = () => {
    const{expLabel,expAmount,expTeam,expDate,expCat}=form;
    if(!expLabel||!expAmount){toast$("Label and amount required","error");return;}
    setData(p=>({...p,expenses:[...p.expenses,{id:Date.now(),teamId:expTeam?Number(expTeam):null,label:expLabel,amount:Number(expAmount),date:expDate||today(),category:expCat||"Other",driveFileId:null,driveUrl:null,receiptName:null}]}));
    setForm({});setModal(null);toast$("Expense logged!");
  };
  const markPaid=(playerId,method,customAmount)=>{
    const pl=data.players.find(p=>p.id===playerId);
    const tm=pl?teamMap[pl.teamId]:null;
    const amount = customAmount || tm?.fee || 0;
    setData(p=>({...p,payments:[...p.payments,{id:Date.now(),playerId,amount,date:today(),method,zeffyRef:""}]}));
    setModal(null);setForm({});
    toast$(`${fmt(amount)} recorded!`);
  };
  const saveNote=(playerId,note)=>{setData(p=>({...p,players:p.players.map(pl=>pl.id===playerId?{...pl,note}:pl)}));setExpandNote(null);toast$("Note saved");};
  const toggleWaiver=(playerId)=>{setData(p=>({...p,players:p.players.map(pl=>pl.id===playerId?{...pl,waiver:!pl.waiver}:pl)}));toast$("Waiver updated");};
  const toggleBooked = (eventId) => {
    setData(p=>({...p,events:p.events.map(e=>e.id===eventId?{...e,booked:!e.booked,bookingPaid:!e.booked?e.bookingPaid:false}:e)}));
    toast$("Booking status updated");
  };
  const toggleBookingPaid = (eventId) => {
    setData(p=>({...p,events:p.events.map(e=>e.id===eventId?{...e,bookingPaid:!e.bookingPaid,booked:true}:e)}));
    toast$("Payment status updated");
  };
  const saveEventBooking = (eventId, fields) => {
    setData(p=>({...p,events:p.events.map(e=>e.id===eventId?{...e,...fields}:e)}));
    setSelectedEvent(null);
    toast$("Event saved");
  };
  const deleteEvent = (eventId) => {
    setData(p=>({...p,events:p.events.filter(e=>e.id!==eventId)}));
    setSelectedEvent(null);
    toast$("Event removed");
  };
  const addEvent=()=>{
    const{evtTitle,evtTeam,evtType,evtDate,evtTime,evtEndTime,evtLocation,evtNotes,evtCost,evtRef,evtBooked,evtBookingPaid}=form;
    if(!evtTitle||!evtTeam||!evtDate){toast$("Title, team, date required","error");return;}
    setData(p=>({...p,events:[...p.events,{id:Date.now(),teamId:Number(evtTeam),type:evtType||"Practice",title:evtTitle,date:evtDate,time:evtTime||"",endTime:evtEndTime||"",location:evtLocation||"",notes:evtNotes||"",booked:!!evtBooked,bookingPaid:!!evtBookingPaid,bookingCost:Number(evtCost||0),bookingRef:evtRef||"",bookingNotes:""}]}));
    setForm({});setModal(null);toast$("Event added!");
  };
  const addTeam=()=>{
    const{tName,tSport,tFee,tColor,tDeadline}=form;
    if(!tName||!tFee){toast$("Name and fee required","error");return;}
    if(form.editTeamId) {
      // Edit existing
      setData(p=>({...p,teams:p.teams.map(t=>t.id===form.editTeamId?{...t,name:tName,sport:tSport||t.sport,fee:Number(tFee),color:tColor||t.color,deadline:tDeadline||t.deadline}:t)}));
      setForm({});setModal(null);toast$("Team updated!");
    } else {
      setData(p=>({...p,teams:[...p.teams,{id:Date.now(),name:tName,sport:tSport||"Other",fee:Number(tFee),color:tColor||COLORS[p.teams.length%COLORS.length],deadline:tDeadline||"",seasonId:season}]}));
      setForm({});setModal(null);toast$("Team added!");
    }
  };
  const deleteTeam=(teamId)=>{
    if(!window.confirm("Delete this team? Players on this team will also be removed.")) return;
    setData(p=>({...p,
      teams:p.teams.filter(t=>t.id!==teamId),
      players:p.players.filter(pl=>pl.teamId!==teamId),
      payments:p.payments.filter(pay=>!p.players.filter(pl=>pl.teamId===teamId).map(pl=>pl.id).includes(pay.playerId)),
      events:p.events.filter(e=>e.teamId!==teamId),
    }));
    toast$("Team deleted");
  };
  const deleteSeason=(sid)=>{
    if(data.seasons.length<=1){toast$("Can't delete the only season","error");return;}
    if(!window.confirm("Delete this season? All associated data will remain but won't appear under this season.")) return;
    const newActive = sid===season ? data.seasons.find(s=>s.id!==sid)?.id : season;
    setData(p=>({...p,seasons:p.seasons.filter(s=>s.id!==sid),activeSeason:newActive||season}));
    toast$("Season deleted");
  };
  const saveSeason=(sid,label)=>{
    setData(p=>({...p,seasons:p.seasons.map(s=>s.id===sid?{...s,label}:s)}));
    setModal(null);setForm({});toast$("Season renamed!");
  };
  const addPlayer=()=>{
    const{pName,pEmail,pTeam}=form;
    if(!pName||!pTeam){toast$("Name and team required","error");return;}
    setData(p=>({...p,players:[...p.players,{id:Date.now(),name:pName,email:pEmail||"",teamId:Number(pTeam),note:"",waiver:false,addedDate:today(),seasonId:season,token:mkToken()}]}));
    setForm({});setModal(null);toast$("Player added!");
  };
  const copyReminderList=()=>{
    const lines=attention.map(p=>`${p.name} (${p.team?.name}) — ${p.email||"no email"} — ${p.daysOn}d on roster`);
    navigator.clipboard.writeText(`UNPAID PLAYERS — ${new Date().toLocaleDateString()}\n\n${lines.join("\n")}`);
    setCopied(true);setTimeout(()=>setCopied(false),2500);toast$("Copied to clipboard!");
  };

  // ── Styles ─────────────────────────────────────────────────────────────────
  const C={bg:"#0B0E17",surf:"#111827",border:"#1E2535",text:"#E2E8F0",muted:"#475569",faint:"#1A2130",blue:"#2563EB",green:"#059669",red:"#DC2626",amber:"#D97706"};
  const card={background:C.surf,border:`1px solid ${C.border}`,borderRadius:16};
  const inp={width:"100%",padding:"10px 14px",background:C.bg,border:`1.5px solid ${C.border}`,borderRadius:10,color:C.text,fontSize:13,outline:"none",fontFamily:"inherit"};
  const b=(v="primary",sm=false)=>{
    const V={primary:{background:C.blue,color:"#fff"},green:{background:C.green,color:"#fff"},ghost:{background:C.faint,color:"#CBD5E1"},red:{background:C.red,color:"#fff"},amber:{background:"#78350F",color:"#FDE68A"},drive:{background:"#052e16",color:"#4ade80",border:"1px solid #14532d"}};
    return{...V[v],border:V[v].border||"none",borderRadius:sm?8:10,padding:sm?"5px 11px":"9px 18px",fontSize:sm?12:13,fontWeight:600,cursor:"pointer",fontFamily:"inherit",transition:"opacity .15s"};
  };
  const nav=(active)=>({border:"none",background:active?"#1a2d4a":"transparent",color:active?"#93C5FD":C.muted,padding:"7px 12px",borderRadius:8,fontSize:12,fontWeight:active?600:400,cursor:"pointer",fontFamily:"inherit",display:"flex",alignItems:"center",gap:7,marginBottom:1,width:"100%",textAlign:"left"});
  const th={padding:"10px 14px",fontSize:11,fontWeight:700,color:C.muted,textTransform:"uppercase",letterSpacing:"0.07em",borderBottom:`1px solid ${C.border}`,textAlign:"left"};
  const td={padding:"13px 14px",fontSize:13,borderBottom:`1px solid #0A0D14`,verticalAlign:"middle"};
  const lbl={fontSize:11,fontWeight:700,color:C.muted,marginBottom:5,display:"block",letterSpacing:"0.05em"};
  const bar=(val,color=C.blue,h=7)=>(<div style={{height:h,borderRadius:99,background:C.faint,overflow:"hidden"}}><div style={{height:"100%",width:`${Math.min(val,100)}%`,background:color,borderRadius:99,transition:"width .5s"}}/></div>);
  const urg=(d)=>d===null?C.muted:d<0?C.red:d<7?"#F59E0B":d<30?C.amber:"#64748B";
  const badge=(playerId,waiver,fee)=>{
    if(waiver) return <span style={{display:"inline-flex",alignItems:"center",gap:4,padding:"3px 10px",borderRadius:99,fontSize:11,fontWeight:700,background:"#1a1740",color:"#a78bfa"}}>🎓 Scholarship</span>;
    const paid=totalPaid(playerId); const full=isPaidFull(playerId,fee);
    if(full)    return <span style={{display:"inline-flex",alignItems:"center",gap:4,padding:"3px 10px",borderRadius:99,fontSize:11,fontWeight:700,background:"#052e16",color:"#4ade80"}}>✓ Paid</span>;
    if(paid>0)  return <span style={{display:"inline-flex",alignItems:"center",gap:4,padding:"3px 10px",borderRadius:99,fontSize:11,fontWeight:700,background:"#1a1a08",color:"#fbbf24"}}>⬡ Partial {fmt(paid)}</span>;
    return           <span style={{display:"inline-flex",alignItems:"center",gap:4,padding:"3px 10px",borderRadius:99,fontSize:11,fontWeight:700,background:"#1c0a0a",color:"#f87171"}}>✕ Unpaid</span>;
  };
  const evtTag=(type)=>(<span style={{padding:"3px 9px",borderRadius:99,fontSize:11,fontWeight:700,background:type==="Tournament"?"#3b0764":"#0c2444",color:type==="Tournament"?"#e9d5ff":"#93c5fd"}}>{type==="Tournament"?"🏆":"🏃"} {type}</span>);

  const navItems=[
    {id:"attention",  icon:"⚠", label:"Needs Attention"},
    {id:"overview",   icon:"▦", label:"Overview"},
    {id:"teams",      icon:"◈", label:"Teams"},
    {id:"players",    icon:"⊕", label:"Players"},
    {id:"reminders",  icon:"📣", label:"Reminders"},
    {id:"announce",   icon:"📢", label:"Announcements"},
    {id:"gear",       icon:"👕", label:"Gear & Sizing"},
    {id:"calendar",   icon:"🗓", label:"Calendar"},
    {id:"schedule",   icon:"📋", label:"Schedule List"},
    {id:"expenses",   icon:"💸", label:"Expenses"},
    {id:"payments",   icon:"◎", label:"Payments"},
    {id:"settings",   icon:"⊙", label:"Settings"},
  ];

  return (
    <div style={{fontFamily:"'Inter','Segoe UI',sans-serif",background:C.bg,minHeight:"100vh",color:C.text,display:"flex"}}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=DM+Mono:wght@400;500&family=Syne:wght@700;800&display=swap');
        *{box-sizing:border-box;margin:0;padding:0}
        ::-webkit-scrollbar{width:4px}::-webkit-scrollbar-track{background:#0B0E17}::-webkit-scrollbar-thumb{background:#1E2535;border-radius:99px}
        table{width:100%;border-collapse:collapse} tr:hover td{background:#0d1120}
        button:hover{opacity:.85} button:active{transform:scale(.97)}
        input:focus,select:focus,textarea:focus{border-color:#2563EB!important} textarea{resize:vertical}
        @keyframes fadeUp{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:translateY(0)}}
        .fade{animation:fadeUp .22s ease}
        @keyframes spin{to{transform:rotate(360deg)}} .spin{animation:spin 1s linear infinite;display:inline-block}
        .rcpt{width:46px;height:46px;border-radius:9px;object-fit:cover;border:1px solid #1E2535;cursor:pointer;transition:transform .15s}
        .rcpt:hover{transform:scale(1.1) rotate(-1deg)}
      `}</style>

      {/* TOAST */}
      {toast&&<div style={{position:"fixed",top:20,right:20,zIndex:999,padding:"12px 20px",borderRadius:10,fontWeight:500,fontSize:13,background:toast.type==="error"?"#450a0a":toast.type==="info"?"#0c1a2e":"#052e16",color:toast.type==="error"?"#fca5a5":toast.type==="info"?"#93c5fd":"#86efac",border:`1px solid ${toast.type==="error"?"#7f1d1d":toast.type==="info"?"#1e3a6e":"#14532d"}`,boxShadow:"0 8px 32px rgba(0,0,0,.5)",animation:"fadeUp .2s ease"}}>{toast.msg}</div>}

      {/* RECEIPT PREVIEW */}
      {preview&&(
        <div style={{position:"fixed",inset:0,background:"rgba(0,0,0,.92)",zIndex:300,display:"flex",alignItems:"center",justifyContent:"center",padding:20}} onClick={()=>setPreview(null)}>
          <div style={{background:C.surf,borderRadius:18,overflow:"hidden",maxWidth:680,width:"100%",border:`1px solid ${C.border}`,boxShadow:"0 32px 80px rgba(0,0,0,.8)"}} onClick={e=>e.stopPropagation()}>
            <div style={{padding:"16px 20px",borderBottom:`1px solid ${C.border}`,display:"flex",justifyContent:"space-between",alignItems:"center"}}>
              <div>
                <div style={{fontWeight:700,color:"#E2E8F0",fontSize:14}}>{preview.label}</div>
                <div style={{fontSize:12,color:C.muted,marginTop:2}}>{preview.date} · {fmt(preview.amount)} · {preview.category}</div>
              </div>
              <div style={{display:"flex",gap:8}}>
                {preview.driveUrl&&<a href={preview.driveUrl} target="_blank" rel="noopener noreferrer" style={{...b("drive",true),textDecoration:"none",display:"inline-flex",alignItems:"center",gap:5}}>↗ Open in Drive</a>}
                <button style={b("ghost",true)} onClick={()=>setPreview(null)}>✕</button>
              </div>
            </div>
            <div style={{padding:32,textAlign:"center",minHeight:200,display:"flex",alignItems:"center",justifyContent:"center",flexDirection:"column",gap:12}}>
              <div style={{fontSize:48}}>📄</div>
              <div style={{fontWeight:700,color:"#E2E8F0",fontSize:15}}>{preview.receiptName||"Receipt"}</div>
              <div style={{fontSize:13,color:C.muted}}>Saved to Google Drive · {preview.drivePath||"PayTrack / Receipts"}</div>
              {preview.driveUrl&&<a href={preview.driveUrl} target="_blank" rel="noopener noreferrer" style={{color:"#93c5fd",fontSize:13,marginTop:4}}>Open full receipt in Google Drive →</a>}
            </div>
          </div>
        </div>
      )}

      {/* SIDEBAR */}
      <div style={{width:210,background:"#0b0d15",borderRight:`1px solid ${C.border}`,display:"flex",flexDirection:"column",position:"fixed",top:0,left:0,height:"100vh",zIndex:50,padding:"20px 14px",overflowY:"auto",overflowX:"hidden"}}>
        <div style={{marginBottom:14}}>
          <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:4}}>
            <img src={ORG_LOGO} alt="Play Manakoa" style={{width:36,height:36,borderRadius:8,objectFit:"contain",background:"#1a1a2e",padding:2}}/>
            <div>
              <div style={{fontFamily:"'Syne',sans-serif",fontSize:13,fontWeight:800,color:"#F1F5F9"}}>PayTrack</div>
              <div style={{fontSize:9,color:C.muted}}>PLAY MANAKOA</div>
            </div>
          </div>
        </div>
        <div style={{marginBottom:10,padding:"8px 10px",background:C.faint,borderRadius:8}}>
          <div style={{fontSize:10,color:C.muted,fontWeight:700,marginBottom:5}}>SEASON</div>
          <select style={{...inp,padding:"4px 6px",fontSize:12,background:"transparent",border:"none",color:C.text,width:"100%"}} value={data.activeSeason} onChange={e=>setData(p=>({...p,activeSeason:e.target.value}))}>
            {data.seasons.map(s=><option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
        </div>
        {navItems.map(n=>(
          <button key={n.id} style={nav(view===n.id)} onClick={()=>setView(n.id)}>
            <span>{n.icon}</span><span>{n.label}</span>
            {n.id==="attention"&&attention.length>0&&<span style={{marginLeft:"auto",background:C.red,color:"#fff",borderRadius:99,fontSize:10,fontWeight:700,padding:"1px 7px"}}>{attention.length}</span>}
          </button>
        ))}
        {/* Drive status + lock */}
        <div style={{marginTop:"auto",paddingTop:14,borderTop:`1px solid ${C.border}`}}>
          <div style={{padding:"10px 12px",background:"#052e16",borderRadius:10,border:"1px solid #14532d",marginBottom:8}}>
            <div style={{fontSize:11,fontWeight:700,color:"#4ade80"}}>✓ Drive Connected</div>
            <div style={{fontSize:10,color:"#166534",marginTop:2}}>kyle@playmanakoa.org</div>
            <a href={`https://drive.google.com/drive/folders/${DRIVE_FOLDERS.root}`} target="_blank" rel="noopener noreferrer" style={{fontSize:10,color:"#166534",display:"block",marginTop:4}}>↗ Open PayTrack folder</a>
          </div>
          <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:6}}>
            <span style={{fontSize:10,color:saveFlash?"#4ade80":"#1E2535",transition:"color .3s",fontWeight:saveFlash?700:400}}>
              {saveFlash?"✓ Saved":"●  Auto-save on"}
            </span>
          </div>
          <button style={{...b("ghost",true),width:"100%",fontSize:11,color:"#475569",display:"flex",alignItems:"center",gap:6,justifyContent:"center"}}
            onClick={()=>{sessionStorage.removeItem("pt_admin");window.location.reload();}}>
            🔒 Lock Dashboard
          </button>
        </div>
      </div>

      {/* MAIN */}
      <div style={{marginLeft:210,flex:1,padding:"28px 32px",maxWidth:"calc(100vw - 210px)"}}>

        {/* NEEDS ATTENTION */}
        {view==="attention"&&(
          <div className="fade">
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",marginBottom:24}}>
              <div>
                <div style={{fontFamily:"'Syne',sans-serif",fontSize:24,fontWeight:800,color:"#F1F5F9"}}>Needs Attention</div>
                <div style={{fontSize:13,color:C.muted,marginTop:4}}>{attention.length===0?"Everyone's paid — great work! 🎉":`${attention.length} unpaid · ${fmt(gStats.remaining)} outstanding`}</div>
              </div>
              {attention.length>0&&<button style={b("amber")} onClick={copyReminderList}>{copied?"✓ Copied!":"📋 Copy Email List"}</button>}
            </div>
            {attention.length===0
              ?<div style={{...card,padding:48,textAlign:"center"}}><div style={{fontSize:48,marginBottom:12}}>🏆</div><div style={{fontFamily:"'Syne',sans-serif",fontSize:20,fontWeight:800,color:"#F1F5F9"}}>All clear!</div></div>
              :sTeams.map(team=>{
                const tp=attention.filter(p=>p.teamId===team.id); if(!tp.length) return null;
                const ts=tStats.find(t=>t.id===team.id);
                return(
                  <div key={team.id} style={{...card,marginBottom:14,overflow:"hidden"}}>
                    <div style={{padding:"12px 18px",background:"#0d1020",borderBottom:`1px solid ${C.border}`,display:"flex",justifyContent:"space-between",alignItems:"center"}}>
                      <div style={{display:"flex",alignItems:"center",gap:10}}><div style={{width:9,height:9,borderRadius:"50%",background:team.color}}/><span style={{fontWeight:700,color:"#CBD5E1",fontSize:13}}>{team.name}</span><span style={{fontSize:12,color:C.muted}}>{tp.length} unpaid</span></div>
                      {ts?.deadline&&<span style={{fontSize:12,color:urg(ts.daysLeft),fontWeight:700}}>{ts.daysLeft<0?"OVERDUE":ts.daysLeft===0?"DUE TODAY":`${ts.daysLeft}d left`}</span>}
                    </div>
                    <table>
                      <thead><tr><th style={th}>Player</th><th style={th}>Email</th><th style={th}>On Roster</th><th style={th}>Due</th><th style={th}>Note</th><th style={th}>Action</th></tr></thead>
                      <tbody>
                        {tp.map(p=>(
                          <tr key={p.id}>
                            <td style={{...td,fontWeight:600,color:"#E2E8F0"}}>{p.name}</td>
                            <td style={{...td,fontSize:12,color:C.muted}}>{p.email||"—"}</td>
                            <td style={{...td,color:p.daysOn>14?C.red:"#64748B",fontWeight:p.daysOn>14?700:400}}>{p.daysOn}d</td>
                            <td style={{...td,color:urg(p.daysLeft),fontWeight:600,fontSize:12}}>{p.daysLeft===null?"—":p.daysLeft<0?`${Math.abs(p.daysLeft)}d OVERDUE`:p.daysLeft===0?"TODAY":`${p.daysLeft}d`}</td>
                            <td style={td}>{expandNote===p.id?<NoteEditor player={p} onSave={n=>saveNote(p.id,n)} onCancel={()=>setExpandNote(null)}/>:<span style={{cursor:"pointer",fontSize:12,color:p.note?C.text:"#1E2535",maxWidth:150,display:"block",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}} onClick={()=>setExpandNote(p.id)}>{p.note||"+ note"}</span>}</td>
                            <td style={td}><div style={{display:"flex",gap:6}}><button style={b("green",true)} onClick={()=>{setForm({markId:p.id});setModal("markPaid");}}>Record Pay</button><button style={b("ghost",true)} onClick={()=>toggleWaiver(p.id)}>Scholarship</button></div></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                );
              })}
            {upcoming.length>0&&(
              <div style={{...card,padding:20,marginTop:8}}>
                <div style={{fontSize:11,fontWeight:700,color:C.muted,marginBottom:12}}>UPCOMING EVENTS</div>
                <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fill,minmax(220px,1fr))",gap:10}}>
                  {upcoming.map(e=>{const team=teamMap[e.teamId];return(
                    <div key={e.id} style={{background:C.faint,borderLeft:`3px solid ${team?.color||C.blue}`,borderRadius:10,padding:"12px 14px"}}>
                      <div style={{display:"flex",justifyContent:"space-between",marginBottom:5}}>{evtTag(e.type)}<span style={{fontSize:11,color:C.muted}}>{e.date}</span></div>
                      <div style={{fontWeight:600,fontSize:13,color:"#E2E8F0"}}>{e.title}</div>
                      <div style={{fontSize:11,color:C.muted,marginTop:3}}>{team?.name}{e.time?` · ${e.time}`:""}</div>
                      {e.location&&<div style={{fontSize:11,color:"#374151",marginTop:2}}>📍 {e.location}</div>}
                    </div>
                  );})}
                </div>
              </div>
            )}
          </div>
        )}

        {/* OVERVIEW */}
        {view==="overview"&&(
          <div className="fade">
            <div style={{fontFamily:"'Syne',sans-serif",fontSize:24,fontWeight:800,color:"#F1F5F9",marginBottom:20}}>Overview</div>
            <div style={{...card,padding:28,marginBottom:16,background:"linear-gradient(135deg,#0d1a3a,#111827)",border:"1px solid #1e3a6e"}}>
              <div style={{fontSize:11,fontWeight:700,color:C.blue,letterSpacing:"0.1em",marginBottom:10}}>COLLECTED vs EXPECTED</div>
              <div style={{display:"flex",alignItems:"baseline",gap:12,flexWrap:"wrap",marginBottom:8}}>
                <span style={{fontFamily:"'Syne',sans-serif",fontSize:48,fontWeight:800,color:"#F1F5F9",lineHeight:1}}>{fmt(gStats.collected)}</span>
                <span style={{fontSize:18,color:C.muted}}>/ {fmt(gStats.expected)}</span>
                <span style={{fontSize:32,fontWeight:800,color:gStats.pct>=80?C.green:gStats.pct>=50?"#F59E0B":C.red,marginLeft:"auto"}}>{gStats.pct}%</span>
              </div>
              {bar(gStats.pct,gStats.pct>=80?C.green:gStats.pct>=50?"#F59E0B":C.red,10)}
              <div style={{display:"flex",gap:20,marginTop:16,flexWrap:"wrap"}}>
                {[{l:"Remaining",v:fmt(gStats.remaining),c:C.red},{l:"Unpaid",v:gStats.unpaid,c:"#F59E0B"},{l:"Expenses",v:fmt(gStats.totalExp),c:C.muted},{l:"Net Revenue",v:fmt(gStats.net),c:gStats.net>=0?C.green:C.red}].map(s=>(
                  <div key={s.l}><div style={{fontFamily:"'Syne',sans-serif",fontSize:22,fontWeight:800,color:s.c}}>{s.v}</div><div style={{fontSize:11,color:C.muted}}>{s.l}</div></div>
                ))}
              </div>
            </div>
            <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fill,minmax(260px,1fr))",gap:14}}>
              {tStats.map(t=>(
                <div key={t.id} style={{...card,padding:20,cursor:"pointer",transition:"border-color .15s"}} onClick={()=>{setOpenTeamId(t.id);setView("teams");}} onMouseEnter={e=>e.currentTarget.style.borderColor=t.color} onMouseLeave={e=>e.currentTarget.style.borderColor=C.border}>
                  <div style={{display:"flex",justifyContent:"space-between",marginBottom:10}}>
                    <div><span style={{fontSize:18}}>{SPORT_ICONS[t.sport]||"🏅"}</span><div style={{fontWeight:700,fontSize:13,color:"#E2E8F0",marginTop:4}}>{t.name}</div><div style={{fontSize:11,color:C.muted}}>{t.paid.length+t.waivers.length}/{t.pl.length} cleared</div></div>
                    <div style={{textAlign:"right"}}><div style={{fontFamily:"'Syne',sans-serif",fontSize:18,fontWeight:800,color:t.pct>=80?C.green:t.pct>=50?"#F59E0B":C.red}}>{t.pct}%</div>{t.daysLeft!==null&&<div style={{fontSize:10,color:urg(t.daysLeft),fontWeight:700}}>{t.daysLeft<0?"OVERDUE":t.daysLeft===0?"TODAY":`${t.daysLeft}d left`}</div>}</div>
                  </div>
                  {bar(t.pct,t.color)}
                  <div style={{display:"flex",justifyContent:"space-between",marginTop:8,fontSize:11}}><span style={{color:C.green,fontWeight:600}}>{fmt(t.collected)}</span><span style={{color:C.muted}}>{fmt(t.expected)}</span></div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* TEAMS */}
        {view==="teams"&&(
          <div className="fade">
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:20}}>
              <div style={{fontFamily:"'Syne',sans-serif",fontSize:24,fontWeight:800,color:"#F1F5F9"}}>Teams</div>
              <button style={b("primary")} onClick={()=>{setForm({});setModal("addTeam");}}>+ New Team</button>
            </div>
            {tStats.length===0&&<div style={{...card,padding:40,textAlign:"center",color:C.muted}}>No teams yet. Click "+ New Team" to get started.</div>}
            {tStats.map(t=>{
              const isOpen=openTeamId===t.id;
              return(
                <div key={t.id} style={{...card,marginBottom:12,overflow:"hidden"}}>
                  <div style={{padding:"12px 16px",display:"flex",alignItems:"center",gap:12}}>
                    <div style={{width:10,height:10,borderRadius:"50%",background:t.color,flexShrink:0}}/>
                    <div style={{flex:1,cursor:"pointer"}} onClick={()=>setOpenTeamId(isOpen?null:t.id)}>
                      <div style={{display:"flex",alignItems:"baseline",gap:8}}>
                        <span style={{fontWeight:700,fontSize:14,color:"#E2E8F0"}}>{t.name}</span>
                        <span style={{fontSize:11,color:C.muted}}>{SPORT_ICONS[t.sport]||"🏅"} {t.sport} · {t.pl.length} players · {fmt(t.fee)}/player</span>
                      </div>
                      <div style={{marginTop:5}}>{bar(t.pct,t.color,4)}</div>
                    </div>
                    <div style={{textAlign:"right",minWidth:70}}>
                      <div style={{fontFamily:"'Syne',sans-serif",fontSize:16,fontWeight:800,color:t.pct>=80?C.green:t.pct>=50?"#F59E0B":C.red}}>{t.pct}%</div>
                      <div style={{fontSize:10,color:C.muted}}>{fmt(t.collected)} / {fmt(t.expected)}</div>
                    </div>
                    {/* Edit / Delete buttons */}
                    <div style={{display:"flex",gap:5,flexShrink:0}}>
                      <button style={b("ghost",true)} onClick={e=>{e.stopPropagation();setForm({editTeamId:t.id,tName:t.name,tSport:t.sport,tFee:t.fee,tColor:t.color,tDeadline:t.deadline});setModal("addTeam");}}>✏ Edit</button>
                      <button style={b("red",true)} onClick={e=>{e.stopPropagation();deleteTeam(t.id);}}>🗑</button>
                      <span style={{color:C.muted,cursor:"pointer",padding:"0 4px"}} onClick={()=>setOpenTeamId(isOpen?null:t.id)}>{isOpen?"▲":"▼"}</span>
                    </div>
                  </div>
                  {isOpen&&(
                    <div>
                      <div style={{display:"flex",gap:10,padding:"0 16px 12px",flexWrap:"wrap"}}>
                        {[{l:"Collected",v:fmt(t.collected),c:C.green},{l:"Remaining",v:fmt(t.expected-t.collected),c:C.red},{l:"Net",v:fmt(t.net),c:t.net>=0?C.green:C.red},{l:"Scholarships",v:t.waivers.length,c:"#a78bfa"}].map(s=>(
                          <div key={s.l} style={{background:C.bg,borderRadius:10,padding:"8px 14px",flex:"1 1 70px",textAlign:"center"}}><div style={{fontFamily:"'Syne',sans-serif",fontSize:16,fontWeight:800,color:s.c}}>{s.v}</div><div style={{fontSize:10,color:C.muted}}>{s.l}</div></div>
                        ))}
                      </div>
                      <table>
                        <thead><tr><th style={th}>Player</th><th style={th}>Status</th><th style={th}>Days</th><th style={th}>Note</th><th style={th}>Action</th></tr></thead>
                        <tbody>
                          {t.pl.map(p=>{return(
                            <tr key={p.id}>
                              <td style={{...td,fontWeight:600,color:"#E2E8F0"}}>{p.name}<div style={{fontSize:11,color:C.muted}}>{p.email}</div></td>
                              <td style={td}>{badge(p.id,p.waiver,t.fee)}</td>
                              <td style={{...td,color:"#64748B",fontSize:12}}>{dSince(p.addedDate)}d</td>
                              <td style={td}>{expandNote===p.id?<NoteEditor player={p} onSave={n=>saveNote(p.id,n)} onCancel={()=>setExpandNote(null)}/>:<span style={{cursor:"pointer",fontSize:12,color:p.note?C.text:"#1E2535"}} onClick={()=>setExpandNote(p.id)}>{p.note||"+ note"}</span>}</td>
                              <td style={td}><div style={{display:"flex",gap:5}}>
                                {!isPaidFull(p.id,t.fee)&&!p.waiver&&<button style={b("green",true)} onClick={()=>{setForm({markId:p.id});setModal("markPaid");}}>Pay</button>}
                                <button style={b("ghost",true)} onClick={()=>toggleWaiver(p.id)}>{p.waiver?"Remove Scholarship":"Scholarship"}</button>
                              </div></td>
                            </tr>
                          );})}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* PLAYERS */}
        {view==="players"&&(
          <div className="fade">
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:18}}>
              <div>
                <div style={{fontFamily:"'Syne',sans-serif",fontSize:24,fontWeight:800,color:"#F1F5F9"}}>Players</div>
                <div style={{fontSize:12,color:C.muted,marginTop:3}}>Each player has a unique private payment link — tap 🔗 to copy</div>
              </div>
              <button style={b("primary")} onClick={()=>{setForm({});setModal("addPlayer");}}>+ Player</button>
            </div>
            <input style={{...inp,marginBottom:14,maxWidth:380}} placeholder="Search…" value={search} onChange={e=>setSearch(e.target.value)}/>
            <div style={card}>
              <table>
                <thead><tr>
                  <th style={th}>Player</th>
                  <th style={th}>Team</th>
                  <th style={th}>Status</th>
                  <th style={th}>Days</th>
                  <th style={th}>Emergency</th>
                  <th style={th}>Gear</th>
                  <th style={th}>Note</th>
                  <th style={th}>Portal Link</th>
                  <th style={th}>Actions</th>
                </tr></thead>
                <tbody>
                  {sPlayers.filter(p=>!search||p.name.toLowerCase().includes(search.toLowerCase())||p.email.toLowerCase().includes(search.toLowerCase())||teamMap[p.teamId]?.name.toLowerCase().includes(search.toLowerCase())).map(p=>{
                    const pay=payMap[p.id]?.[0];const team=teamMap[p.teamId];
                    const portalUrl = `${window.location.origin}${window.location.pathname}?player=${p.token}`;
                    const justCopied = copiedToken === p.id;
                    const ec=p.emergency||{}; const hasEC=!!(ec.name&&ec.phone);
                    const hasGear=!!p.gear?.submitted;
                    return(<tr key={p.id}>
                      <td style={{...td,fontWeight:600,color:"#E2E8F0"}}>{p.name}<div style={{fontSize:11,color:C.muted}}>{p.email}</div></td>
                      <td style={td}><span style={{display:"inline-flex",alignItems:"center",gap:6}}><span style={{width:7,height:7,borderRadius:"50%",background:team?.color,display:"inline-block"}}/><span style={{color:"#94A3B8",fontSize:12}}>{team?.name}</span></span></td>
                      <td style={td}>{badge(p.id,p.waiver,teamMap[p.teamId]?.fee)}</td>
                      <td style={{...td,color:!pay&&!p.waiver&&dSince(p.addedDate)>14?C.red:C.muted}}>{dSince(p.addedDate)}d</td>
                      <td style={td}>
                        {hasEC
                          ? <div style={{fontSize:11,lineHeight:1.5}}><div style={{color:"#4ade80",fontWeight:600}}>{ec.name}</div><div style={{color:C.muted}}>{ec.phone}</div>{ec.medicalNotes&&<div style={{color:"#FDE68A",fontSize:10,marginTop:2}}>⚕ {ec.medicalNotes}</div>}</div>
                          : <span style={{fontSize:11,color:"#f87171"}}>⚠ Missing</span>
                        }
                      </td>
                      <td style={td}>
                        {hasGear
                          ? <div style={{fontSize:11,lineHeight:1.5,color:"#4ade80"}}><div>Jersey: {p.gear?.jerseySize}</div>{p.gear?.number&&<div style={{color:C.muted}}>#{p.gear.number}</div>}</div>
                          : <span style={{fontSize:11,color:"#f87171"}}>⚠ Missing</span>
                        }
                      </td>
                      <td style={td}>{expandNote===p.id?<NoteEditor player={p} onSave={n=>saveNote(p.id,n)} onCancel={()=>setExpandNote(null)}/>:<span style={{cursor:"pointer",fontSize:12,color:p.note?C.text:"#1E2535"}} onClick={()=>setExpandNote(p.id)}>{p.note||"+ note"}</span>}</td>
                      <td style={td}>
                        <button style={{...b("ghost",true),display:"inline-flex",alignItems:"center",gap:5,background:justCopied?"#052e16":"#1A2130",color:justCopied?"#4ade80":"#94A3B8",border:justCopied?"1px solid #14532d":"none"}}
                          onClick={()=>{navigator.clipboard.writeText(portalUrl);setCopiedToken(p.id);setTimeout(()=>setCopiedToken(null),2500);}}>
                          {justCopied?"✓ Copied":"🔗 Copy Link"}
                        </button>
                      </td>
                      <td style={td}><div style={{display:"flex",gap:6}}>{!pay&&!p.waiver&&<button style={b("green",true)} onClick={()=>{setForm({markId:p.id});setModal("markPaid");}}>Record Pay</button>}<button style={b("ghost",true)} onClick={()=>toggleWaiver(p.id)}>{p.waiver?"Remove Scholarship":"Scholarship"}</button></div></td>
                    </tr>);
                  })}
                </tbody>
              </table>
            </div>

            {/* Bulk copy section */}
            <div style={{...card,padding:20,marginTop:14}}>
              <div style={{fontSize:12,fontWeight:700,color:C.muted,marginBottom:12}}>BULK — COPY ALL UNPAID LINKS</div>
              <div style={{fontSize:12,color:"#475569",marginBottom:14,lineHeight:1.7}}>
                Copy a ready-to-send message with each unpaid player's private payment link. Paste into a text or email to their parent.
              </div>
              <button style={b("amber")} onClick={()=>{
                const base = `${window.location.origin}${window.location.pathname}`;
                const lines = attention.map(p=>`${p.name} (${p.team?.name}) — pay here: ${base}?player=${p.token}`);
                const msg = `Hi! This is ${ORG_NAME}. Here are your personalized payment links for the Spring 2026 season:\n\n${lines.join("\n\n")}\n\nEach link is private — please don't share it. Questions? Reply to this message.`;
                navigator.clipboard.writeText(msg);
                toast$(`${attention.length} payment links copied!`);
              }}>
                📋 Copy {attention.length} Unpaid Links
              </button>
            </div>
          </div>
        )}

        {/* ══ CALENDAR ══ */}
        {view==="calendar"&&(()=>{
          // Parse calMonth into year/month numbers
          const [cyear, cmon] = calMonth.split("-").map(Number);
          const MNAMES = ["January","February","March","April","May","June","July","August","September","October","November","December"];
          const MSHORT = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

          // Navigate months
          const shiftMonth = (delta) => {
            const d = new Date(cyear, cmon-1+delta, 1);
            setCalMonth(`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}`);
          };

          // Calendar grid: days in month
          const firstDay = new Date(cyear, cmon-1, 1).getDay(); // 0=Sun
          const daysInMonth = new Date(cyear, cmon, 0).getDate();
          const todayStr = today();

          // Filter events for this month + team
          const monthEvents = data.events.filter(e => {
            const [ey, em] = e.date.split("-").map(Number);
            if (ey !== cyear || em !== cmon) return false;
            if (calTeam !== "all" && e.teamId !== Number(calTeam)) return false;
            return true;
          });

          // Group by day
          const byDay = {};
          monthEvents.forEach(e => {
            const day = parseInt(e.date.split("-")[2], 10);
            if (!byDay[day]) byDay[day] = [];
            byDay[day].push(e);
          });

          // Booking summary stats for this month
          const totalEvents  = monthEvents.length;
          const booked       = monthEvents.filter(e=>e.booked).length;
          const unbooked     = totalEvents - booked;
          const bookingCost  = monthEvents.reduce((s,e)=>s+Number(e.bookingCost||0),0);
          const bookingPaid  = monthEvents.filter(e=>e.bookingPaid).reduce((s,e)=>s+Number(e.bookingCost||0),0);
          const bookingOwed  = bookingCost - bookingPaid;

          const bookingDot = (e) => {
            if (!e.booked)      return {bg:"#7f1d1d",label:"Not booked"};
            if (!e.bookingPaid) return {bg:"#78350f",label:"Booked, unpaid"};
            return                     {bg:"#14532d",label:"Booked & paid"};
          };

          return (
            <div className="fade">
              {/* Header */}
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",marginBottom:20,flexWrap:"wrap",gap:12}}>
                <div>
                  <div style={{fontFamily:"'Syne',sans-serif",fontSize:24,fontWeight:800,color:"#F1F5F9"}}>Calendar</div>
                  <div style={{fontSize:12,color:C.muted,marginTop:3}}>Gym bookings, practices & tournaments</div>
                </div>
                <div style={{display:"flex",gap:8,alignItems:"center",flexWrap:"wrap"}}>
                  <select style={{...inp,width:"auto"}} value={calTeam} onChange={e=>setCalTeam(e.target.value)}>
                    <option value="all">All Teams</option>
                    {sTeams.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}
                  </select>
                  <button style={b("ghost")} onClick={()=>shiftMonth(-1)}>‹ Prev</button>
                  <span style={{fontFamily:"'Syne',sans-serif",fontWeight:700,fontSize:15,color:"#F1F5F9",minWidth:140,textAlign:"center"}}>{MNAMES[cmon-1]} {cyear}</span>
                  <button style={b("ghost")} onClick={()=>shiftMonth(1)}>Next ›</button>
                  <button style={b("primary")} onClick={()=>{setForm({});setModal("addEvent");}}>+ Event</button>
                </div>
              </div>

              {/* Month booking stats */}
              <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fill,minmax(140px,1fr))",gap:10,marginBottom:18}}>
                {[
                  {l:"Events this month", v:totalEvents,        c:"#93c5fd"},
                  {l:"Booked",            v:booked,             c:C.green},
                  {l:"Not yet booked",    v:unbooked,           c:unbooked>0?C.red:"#374151"},
                  {l:"Venue costs",       v:fmt(bookingCost),   c:"#F59E0B"},
                  {l:"Venue paid",        v:fmt(bookingPaid),   c:C.green},
                  {l:"Venue owed",        v:fmt(bookingOwed),   c:bookingOwed>0?C.red:"#374151"},
                ].map(s=>(
                  <div key={s.l} style={{...card,padding:"12px 16px"}}>
                    <div style={{fontFamily:"'Syne',sans-serif",fontSize:20,fontWeight:800,color:s.c}}>{s.v}</div>
                    <div style={{fontSize:10,color:C.muted,marginTop:2}}>{s.l}</div>
                  </div>
                ))}
              </div>

              {/* Legend */}
              <div style={{display:"flex",gap:16,marginBottom:14,flexWrap:"wrap"}}>
                {[["#14532d","Booked & paid"],["#78350f","Booked, not paid"],["#7f1d1d","Not booked"]].map(([bg,label])=>(
                  <div key={label} style={{display:"flex",alignItems:"center",gap:6,fontSize:11,color:C.muted}}>
                    <div style={{width:10,height:10,borderRadius:3,background:bg}}/>
                    {label}
                  </div>
                ))}
              </div>

              {/* Calendar grid */}
              <div style={{...card,overflow:"hidden",marginBottom:16}}>
                {/* Day headers */}
                <div style={{display:"grid",gridTemplateColumns:"repeat(7,1fr)",borderBottom:`1px solid ${C.border}`}}>
                  {["Sun","Mon","Tue","Wed","Thu","Fri","Sat"].map(d=>(
                    <div key={d} style={{padding:"10px 0",textAlign:"center",fontSize:11,fontWeight:700,color:C.muted,letterSpacing:"0.05em"}}>{d}</div>
                  ))}
                </div>
                {/* Day cells */}
                <div style={{display:"grid",gridTemplateColumns:"repeat(7,1fr)"}}>
                  {/* Empty leading cells */}
                  {Array.from({length:firstDay}).map((_,i)=>(
                    <div key={`e${i}`} style={{minHeight:90,borderRight:`1px solid ${C.border}`,borderBottom:`1px solid ${C.border}`,background:"#0a0d14"}}/>
                  ))}
                  {/* Day cells */}
                  {Array.from({length:daysInMonth}).map((_,i)=>{
                    const day = i+1;
                    const dateStr = `${cyear}-${String(cmon).padStart(2,"0")}-${String(day).padStart(2,"0")}`;
                    const isToday = dateStr === todayStr;
                    const isPast  = dateStr < todayStr;
                    const dayEvts = byDay[day] || [];
                    const col = (firstDay + i) % 7;
                    const isLastCol = col === 6;
                    return (
                      <div key={day} style={{minHeight:90,borderRight:isLastCol?"none":`1px solid ${C.border}`,borderBottom:`1px solid ${C.border}`,padding:"6px 6px 4px",background:isPast?"#0a0d14":C.surf,position:"relative"}}>
                        {/* Day number */}
                        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:4}}>
                          <span style={{fontSize:12,fontWeight:isToday?800:400,color:isToday?"#fff":isPast?"#374151":"#94A3B8",background:isToday?C.blue:"transparent",borderRadius:isToday?"50%":"0",width:isToday?22:undefined,height:isToday?22:undefined,display:"flex",alignItems:"center",justifyContent:"center"}}>{day}</span>
                        </div>
                        {/* Events */}
                        {dayEvts.map(e=>{
                          const team=teamMap[e.teamId];
                          const dot=bookingDot(e);
                          return(
                            <div key={e.id}
                              style={{marginBottom:3,padding:"3px 6px",borderRadius:5,background:team?.color+"22",borderLeft:`3px solid ${team?.color||C.blue}`,cursor:"pointer",transition:"opacity .1s"}}
                              onClick={()=>setSelectedEvent(e)}
                              title={`${e.title} — ${dot.label}`}>
                              <div style={{display:"flex",alignItems:"center",gap:4}}>
                                <div style={{width:6,height:6,borderRadius:2,background:dot.bg,flexShrink:0}}/>
                                <span style={{fontSize:10,fontWeight:600,color:"#CBD5E1",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap",maxWidth:80}}>{e.title}</span>
                              </div>
                              {e.time&&<div style={{fontSize:9,color:C.muted,marginLeft:10}}>{e.time}</div>}
                            </div>
                          );
                        })}
                        {/* Add event quick-tap on empty day */}
                        {dayEvts.length===0&&!isPast&&(
                          <div style={{position:"absolute",inset:0,display:"flex",alignItems:"center",justifyContent:"center",opacity:0,transition:"opacity .15s",cursor:"pointer"}}
                            onMouseEnter={e=>e.currentTarget.style.opacity="1"}
                            onMouseLeave={e=>e.currentTarget.style.opacity="0"}
                            onClick={()=>{setForm({evtDate:dateStr});setModal("addEvent");}}>
                            <span style={{fontSize:20,color:C.muted}}>＋</span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Unbooked alerts */}
              {unbooked > 0 && (
                <div style={{...card,padding:20,border:"1px solid #7f1d1d",background:"#1c0a0a"}}>
                  <div style={{fontSize:12,fontWeight:700,color:"#fca5a5",marginBottom:12}}>⚠ {unbooked} event{unbooked!==1?"s":""} not yet booked this month</div>
                  <div style={{display:"flex",flexDirection:"column",gap:8}}>
                    {monthEvents.filter(e=>!e.booked).map(e=>{
                      const team=teamMap[e.teamId];
                      return(
                        <div key={e.id} style={{display:"flex",alignItems:"center",gap:12,padding:"10px 14px",background:"#1c0a0a",borderRadius:10,border:"1px solid #7f1d1d",cursor:"pointer"}} onClick={()=>setSelectedEvent(e)}>
                          <div style={{width:8,height:8,borderRadius:"50%",background:team?.color,flexShrink:0}}/>
                          <div style={{flex:1}}>
                            <span style={{fontWeight:600,fontSize:13,color:"#E2E8F0"}}>{e.title}</span>
                            <span style={{fontSize:12,color:"#f87171",marginLeft:8}}>{e.date} · {e.time}</span>
                            <span style={{fontSize:12,color:"#64748B",marginLeft:8}}>📍 {e.location}</span>
                          </div>
                          <button style={b("ghost",true)} onClick={ev=>{ev.stopPropagation();toggleBooked(e.id);}}>Mark Booked</button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Booked but unpaid */}
              {monthEvents.filter(e=>e.booked&&!e.bookingPaid&&e.bookingCost>0).length > 0 && (
                <div style={{...card,padding:20,marginTop:12,border:"1px solid #78350f",background:"#1c1008"}}>
                  <div style={{fontSize:12,fontWeight:700,color:"#FDE68A",marginBottom:12}}>💰 Venue payments outstanding this month</div>
                  <div style={{display:"flex",flexDirection:"column",gap:8}}>
                    {monthEvents.filter(e=>e.booked&&!e.bookingPaid&&e.bookingCost>0).map(e=>{
                      const team=teamMap[e.teamId];
                      return(
                        <div key={e.id} style={{display:"flex",alignItems:"center",gap:12,padding:"10px 14px",background:"#1c1008",borderRadius:10,border:"1px solid #78350f",cursor:"pointer"}} onClick={()=>setSelectedEvent(e)}>
                          <div style={{width:8,height:8,borderRadius:"50%",background:team?.color,flexShrink:0}}/>
                          <div style={{flex:1}}>
                            <span style={{fontWeight:600,fontSize:13,color:"#E2E8F0"}}>{e.title}</span>
                            <span style={{fontSize:12,color:"#FDE68A",marginLeft:8}}>{fmt(e.bookingCost)} owed</span>
                            {e.bookingRef&&<span style={{fontSize:12,color:"#64748B",marginLeft:8}}>Ref: {e.bookingRef}</span>}
                          </div>
                          <button style={b("green",true)} onClick={ev=>{ev.stopPropagation();toggleBookingPaid(e.id);}}>Mark Paid</button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          );
        })()}

        {/* SCHEDULE LIST */}
        {view==="schedule"&&(
          <div className="fade">
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:18}}>
              <div style={{fontFamily:"'Syne',sans-serif",fontSize:24,fontWeight:800,color:"#F1F5F9"}}>Schedule List</div>
              <button style={b("primary")} onClick={()=>{setForm({});setModal("addEvent");}}>+ Add Event</button>
            </div>
            <div style={{display:"flex",gap:10,marginBottom:16}}>
              <select style={{...inp,width:"auto"}} value={schedTeam} onChange={e=>setSchedTeam(e.target.value)}><option value="all">All Teams</option>{sTeams.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select>
              <select style={{...inp,width:"auto"}} value={schedType} onChange={e=>setSchedType(e.target.value)}><option value="all">All Types</option><option value="Practice">Practices</option><option value="Tournament">Tournaments</option></select>
            </div>
            {(()=>{
              const groups={};
              filteredEvts.forEach(e=>{if(!groups[e.date])groups[e.date]=[];groups[e.date].push(e);});
              if(!Object.keys(groups).length) return <div style={{...card,padding:40,textAlign:"center",color:C.muted}}>No events. Click "+ Add Event" to start.</div>;
              return Object.entries(groups).map(([date,evts])=>{
                const isPast=new Date(date+"T00:00:00")<new Date(today());
                return(
                  <div key={date} style={{marginBottom:16}}>
                    <div style={{fontSize:11,fontWeight:700,color:isPast?"#374151":C.blue,letterSpacing:"0.08em",marginBottom:8}}>{isPast?"✓ ":""}{new Date(date+"T00:00:00").toLocaleDateString("en-US",{weekday:"long",month:"long",day:"numeric"})}</div>
                    {evts.map(e=>{
                      const team=teamMap[e.teamId];
                      const dot = e.booked && e.bookingPaid ? "#14532d" : e.booked ? "#78350f" : "#7f1d1d";
                      const dotLabel = e.booked && e.bookingPaid ? "Booked & paid" : e.booked ? "Booked, unpaid" : "Not booked";
                      return(
                        <div key={e.id} style={{...card,padding:"13px 18px",display:"flex",alignItems:"center",gap:14,marginBottom:8,opacity:isPast?.6:1,borderLeft:`3px solid ${team?.color||C.blue}`,cursor:"pointer"}} onClick={()=>setSelectedEvent(e)}>
                          <div style={{flex:1}}>
                            <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:4}}>
                              {evtTag(e.type)}
                              <span style={{fontWeight:700,fontSize:13,color:"#E2E8F0"}}>{e.title}</span>
                              <span style={{display:"inline-flex",alignItems:"center",gap:4,padding:"2px 8px",borderRadius:99,fontSize:10,fontWeight:700,background:dot+"33",color:dot==="7f1d1d"?"#fca5a5":dot==="14532d"?"#4ade80":"#FDE68A",border:`1px solid ${dot}`,marginLeft:4}}>
                                <div style={{width:5,height:5,borderRadius:"50%",background:"#"+dot.replace("#","")}}/>
                                {dotLabel}
                              </span>
                            </div>
                            <div style={{fontSize:12,color:C.muted,display:"flex",gap:12,flexWrap:"wrap"}}>
                              <span style={{display:"inline-flex",alignItems:"center",gap:5}}><span style={{width:7,height:7,borderRadius:"50%",background:team?.color,display:"inline-block"}}/>{team?.name}</span>
                              {e.time&&<span>🕐 {e.time}{e.endTime?`–${e.endTime}`:""}</span>}
                              {e.location&&<span>📍 {e.location}</span>}
                              {e.bookingCost>0&&<span style={{color:e.bookingPaid?"#4ade80":"#FDE68A"}}>💰 {fmt(e.bookingCost)}{e.bookingPaid?" paid":" owed"}</span>}
                            </div>
                          </div>
                          <div style={{display:"flex",gap:6,flexDirection:"column",alignItems:"flex-end"}}>
                            {!e.booked&&<button style={b("ghost",true)} onClick={ev=>{ev.stopPropagation();toggleBooked(e.id);}}>Mark Booked</button>}
                            {e.booked&&!e.bookingPaid&&<button style={b("green",true)} onClick={ev=>{ev.stopPropagation();toggleBookingPaid(e.id);}}>Mark Paid</button>}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              });
            })()}
          </div>
        )}

        {/* EXPENSES */}
        {view==="expenses"&&(
          <div className="fade">
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:20}}>
              <div>
                <div style={{fontFamily:"'Syne',sans-serif",fontSize:24,fontWeight:800,color:"#F1F5F9"}}>Expenses & Receipts</div>
                <div style={{fontSize:13,color:C.muted,marginTop:3}}>Receipts auto-organized → <a href={`https://drive.google.com/drive/folders/${DRIVE_FOLDERS.receipts}`} target="_blank" rel="noopener noreferrer" style={{color:"#4ade80",textDecoration:"none"}}>PayTrack / Receipts / YYYY / MM-Month ↗</a></div>
              </div>
              <div style={{display:"flex",gap:8}}>
                <button style={b("ghost")} onClick={exportTaxCSV} disabled={exporting}>{exporting?<span className="spin">⟳</span>:"⬇"} {exporting?"Saving…":"Export Tax CSV"}</button>
                <button style={b("primary")} onClick={()=>{setForm({});setModal("addExpense");}}>+ Log Expense</button>
              </div>
            </div>

            {/* Stats row */}
            <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fill,minmax(150px,1fr))",gap:10,marginBottom:18}}>
              {[{l:"Total Expenses",v:fmt(gStats.totalExp),c:C.red},{l:"Collected",v:fmt(gStats.collected),c:C.green},{l:"Net Revenue",v:fmt(gStats.net),c:gStats.net>=0?C.green:C.red},...catTotals.map(([cat,amt])=>({l:cat,v:fmt(amt),c:"#F59E0B"}))].map((s,i)=>(
                <div key={i} style={{...card,padding:"14px 18px"}}><div style={{fontFamily:"'Syne',sans-serif",fontSize:18,fontWeight:800,color:s.c}}>{s.v}</div><div style={{fontSize:10,color:C.muted,marginTop:2}}>{s.l}</div></div>
              ))}
            </div>

            {/* Filters */}
            <div style={{display:"flex",gap:10,marginBottom:14,flexWrap:"wrap"}}>
              <input style={{...inp,flex:1,minWidth:200}} placeholder="Search expenses…" value={search} onChange={e=>setSearch(e.target.value)}/>
              <select style={{...inp,width:"auto"}} value={fCat} onChange={e=>setFCat(e.target.value)}><option value="all">All Categories</option>{TAX_CATS.map(c=><option key={c}>{c}</option>)}</select>
              <select style={{...inp,width:"auto"}} value={fTeam} onChange={e=>setFTeam(e.target.value)}><option value="all">All Teams</option><option value="none">General</option>{sTeams.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select>
            </div>

            <div style={card}>
              <table>
                <thead><tr>
                  <th style={{...th,width:60}}>Receipt</th>
                  <th style={th}>Description</th>
                  <th style={th}>Category</th>
                  <th style={th}>Team</th>
                  <th style={th}>Amount</th>
                  <th style={th}>Date</th>
                  <th style={th}>Actions</th>
                </tr></thead>
                <tbody>
                  {filteredExp.map(exp=>{
                    const team=exp.teamId?teamMap[exp.teamId]:null;
                    const isUp=uploading[exp.id];
                    const hasReceipt=!!exp.driveFileId;
                    return(
                      <tr key={exp.id}>
                        {/* Receipt cell */}
                        <td style={{...td,textAlign:"center"}}>
                          {isUp?(
                            <div style={{width:46,height:46,borderRadius:9,background:C.faint,display:"flex",alignItems:"center",justifyContent:"center"}}>
                              <span className="spin" style={{fontSize:20,color:C.blue}}>⟳</span>
                            </div>
                          ):hasReceipt?(
                            <div className="rcpt" style={{width:46,height:46,background:"#052e16",border:"1px solid #14532d",borderRadius:9,display:"flex",alignItems:"center",justifyContent:"center",cursor:"pointer"}} onClick={()=>setPreview(exp)} title="View receipt">
                              <span style={{fontSize:22}}>📄</span>
                            </div>
                          ):(
                            <div style={{width:46,height:46,borderRadius:9,background:C.faint,border:`2px dashed ${C.border}`,display:"flex",alignItems:"center",justifyContent:"center",cursor:"pointer",fontSize:20,color:"#374151",transition:"border-color .15s"}}
                              onClick={()=>fileRefs.current[exp.id]?.click()}
                              onMouseEnter={e=>e.currentTarget.style.borderColor=C.blue}
                              onMouseLeave={e=>e.currentTarget.style.borderColor=C.border}
                              title="Click to attach receipt">
                              📎
                            </div>
                          )}
                          <input ref={el=>fileRefs.current[exp.id]=el} type="file" accept="image/*,application/pdf" capture="environment" style={{display:"none"}} onChange={e=>{if(e.target.files[0])handleReceiptFile(exp.id,e.target.files[0]);e.target.value="";}}/>
                        </td>
                        <td style={{...td,fontWeight:500,color:"#E2E8F0"}}>{exp.label}</td>
                        <td style={td}><span style={{padding:"3px 9px",borderRadius:99,fontSize:11,fontWeight:600,background:C.faint,color:"#94A3B8"}}>{exp.category}</span></td>
                        <td style={td}>{team?<span style={{display:"inline-flex",alignItems:"center",gap:6}}><span style={{width:7,height:7,borderRadius:"50%",background:team.color,display:"inline-block"}}/><span style={{color:"#94A3B8",fontSize:12}}>{team.name}</span></span>:<span style={{color:C.muted,fontSize:12}}>General</span>}</td>
                        <td style={{...td,fontWeight:700,color:C.red}}>{fmt(exp.amount)}</td>
                        <td style={{...td,color:C.muted,fontSize:12}}>{exp.date}</td>
                        <td style={td}>
                          <div style={{display:"flex",gap:6,flexWrap:"wrap"}}>
                            {!isUp&&<button style={b("ghost",true)} onClick={()=>fileRefs.current[exp.id]?.click()}>{hasReceipt?"↺ Replace":"📎 Attach"}</button>}
                            {hasReceipt&&<button style={b("drive",true)} onClick={()=>setPreview(exp)}>View</button>}
                            {exp.driveUrl&&<a href={exp.driveUrl} target="_blank" rel="noopener noreferrer" style={{...b("drive",true),textDecoration:"none"}}>↗ Drive</a>}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {filteredExp.length===0&&<div style={{padding:32,textAlign:"center",color:C.muted,fontSize:13}}>No expenses match filters.</div>}
            </div>

            {/* Tax tip */}
            <div style={{marginTop:14,padding:"12px 16px",background:"#0c1a2e",border:"1px solid #1e3a6e",borderRadius:12,fontSize:12,color:"#475569",lineHeight:1.7}}>
              <strong style={{color:"#93c5fd"}}>📁 Drive structure:</strong>{" "}
              <a href={`https://drive.google.com/drive/folders/${DRIVE_FOLDERS.receipts}`} target="_blank" rel="noopener noreferrer" style={{color:"#4ade80"}}>Receipts / 2026 / 04-April ↗</a>
              {" · "}
              <a href={`https://drive.google.com/drive/folders/${DRIVE_FOLDERS.receipts}`} target="_blank" rel="noopener noreferrer" style={{color:"#4ade80"}}>Receipts / 2026 / 05-May ↗</a>
              {" · "}
              <a href={`https://drive.google.com/drive/folders/${DRIVE_FOLDERS.exports}`} target="_blank" rel="noopener noreferrer" style={{color:"#4ade80"}}>Tax Exports ↗</a>
              {" · New months are created automatically when you attach a receipt."}
            </div>
          </div>
        )}

        {/* ══ REMINDERS ══ */}
        {view==="reminders"&&(()=>{
          // Build all reminder templates
          const base = `${window.location.origin}${window.location.pathname}`;

          const templates = {
            friendly: (p,team,amt,deadline) =>
`Hi! This is a friendly reminder that ${p.name}'s registration fee for ${team?.name} is due${deadline?` by ${deadline}`:""}.

Amount due: $${amt}
Pay securely here (takes 2 min, no account needed):
${base}?player=${p.token}

Questions? Just reply to this message. Thanks! 🏐`,

            firm: (p,team,amt,deadline) =>
`Hi, this is a follow-up regarding ${p.name}'s unpaid registration for ${team?.name}.

Balance due: $${amt}${deadline?`\nDue date: ${deadline}`:""}

Please complete payment here:
${base}?player=${p.token}

If you have questions or need to discuss payment options, please reach out directly. Thank you.`,

            final: (p,team,amt,deadline) =>
`FINAL NOTICE — ${p.name} · ${team?.name}

Your registration fee of $${amt} is${deadline&&new Date(deadline)<new Date()?" PAST DUE":" due immediately"}.

Roster spots may be released if payment is not received. Please pay now:
${base}?player=${p.token}

Contact us immediately if there is an issue.`,

            event: (evtTitle,evtDate,evtTime,evtLocation,teamName) =>
`Reminder: ${teamName} has ${evtTitle} coming up!

📅 ${evtDate}
🕐 ${evtTime||"TBD"}
📍 ${evtLocation||"TBD"}

See your full schedule at your player link. See you there! 🏐🏈`,
          };

          const unpaidTargets = attention.filter(p => reminderTeam==="all" || p.teamId===Number(reminderTeam));

          const buildMessage = (p) => {
            const team = teamMap[p.teamId];
            const amt  = team?.fee || 0;
            const dl   = team?.deadline || "";
            return templates[reminderType](p, team, amt, dl);
          };

          const copyAll = () => {
            const msgs = unpaidTargets.map(p => {
              const team = teamMap[p.teamId];
              return `--- ${p.name} (${team?.name}) · ${p.email||"no email"} ---\n${buildMessage(p)}`;
            }).join("\n\n" + "─".repeat(40) + "\n\n");
            navigator.clipboard.writeText(msgs);
            setCopiedAll(true);
            setTimeout(()=>setCopiedAll(false), 2500);
            toast$(`${unpaidTargets.length} reminders copied!`);
          };

          return (
            <div className="fade">
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",marginBottom:20,flexWrap:"wrap",gap:12}}>
                <div>
                  <div style={{fontFamily:"'Syne',sans-serif",fontSize:24,fontWeight:800,color:"#F1F5F9"}}>Reminders</div>
                  <div style={{fontSize:12,color:C.muted,marginTop:3}}>Copy messages to paste into text, email, or Zeffy</div>
                </div>
                <button style={b("amber")} onClick={copyAll} disabled={unpaidTargets.length===0}>
                  {copiedAll ? "✓ Copied!" : `📋 Copy All (${unpaidTargets.length})`}
                </button>
              </div>

              {/* Controls */}
              <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10,marginBottom:20}}>
                <div>
                  <label style={lbl}>TONE</label>
                  <div style={{display:"flex",flexDirection:"column",gap:6}}>
                    {[
                      ["friendly","😊 Friendly — first reminder"],
                      ["firm",    "📋 Firm — second follow-up"],
                      ["final",   "🚨 Final notice — last resort"],
                    ].map(([val,label])=>(
                      <button key={val} style={{...b(reminderType===val?"primary":"ghost"),textAlign:"left",fontSize:12,padding:"10px 14px"}} onClick={()=>setReminderType(val)}>
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label style={lbl}>FILTER BY TEAM</label>
                  <select style={inp} value={reminderTeam} onChange={e=>setReminderTeam(e.target.value)}>
                    <option value="all">All Teams ({attention.length} unpaid)</option>
                    {sTeams.map(t=>{
                      const cnt = attention.filter(p=>p.teamId===t.id).length;
                      return <option key={t.id} value={t.id}>{t.name} ({cnt} unpaid)</option>;
                    })}
                  </select>

                  {/* Event reminder section */}
                  <label style={{...lbl,marginTop:16}}>EVENT REMINDER</label>
                  <select style={inp} value={evtReminder||""} onChange={e=>setEvtReminder(e.target.value||null)}>
                    <option value="">Select an upcoming event…</option>
                    {[...data.events]
                      .filter(e=>teamMap[e.teamId]?.seasonId===season&&new Date(e.date)>=new Date())
                      .sort((a,b)=>new Date(a.date)-new Date(b.date))
                      .map(e=>{
                        const t=teamMap[e.teamId];
                        return <option key={e.id} value={e.id}>{e.date} · {t?.name} · {e.title}</option>;
                      })
                    }
                  </select>
                  {evtReminder&&(()=>{
                    const e=data.events.find(ev=>ev.id===Number(evtReminder));
                    const team=teamMap[e?.teamId];
                    const msg=templates.event(e?.title,e?.date,e?.time,e?.location,team?.name);
                    return(
                      <div style={{marginTop:10}}>
                        <div style={{background:C.faint,borderRadius:10,padding:14,fontSize:12,color:"#CBD5E1",whiteSpace:"pre-wrap",lineHeight:1.7,fontFamily:"inherit",maxHeight:140,overflowY:"auto"}}>{msg}</div>
                        <button style={{...b("ghost",true),marginTop:8,width:"100%"}} onClick={()=>{navigator.clipboard.writeText(msg);toast$("Event reminder copied!");}}>
                          📋 Copy Event Reminder
                        </button>
                      </div>
                    );
                  })()}
                </div>
              </div>

              {/* Per-player reminder cards */}
              {unpaidTargets.length===0 ? (
                <div style={{...card,padding:40,textAlign:"center"}}>
                  <div style={{fontSize:32,marginBottom:12}}>🎉</div>
                  <div style={{fontFamily:"'Syne',sans-serif",fontSize:18,fontWeight:800,color:"#F1F5F9"}}>No unpaid players!</div>
                  <div style={{color:C.muted,fontSize:13,marginTop:6}}>Everyone on {reminderTeam==="all"?"all teams":"this team"} has paid.</div>
                </div>
              ) : (
                <div style={{display:"flex",flexDirection:"column",gap:10}}>
                  {unpaidTargets.map(p=>{
                    const team=teamMap[p.teamId];
                    const msg=buildMessage(p);
                    const isPreview = reminderPreview?.player?.id === p.id;
                    return(
                      <div key={p.id} style={{...card,overflow:"hidden"}}>
                        <div style={{padding:"12px 16px",display:"flex",alignItems:"center",gap:12,borderBottom:isPreview?`1px solid ${C.border}`:"none"}}>
                          <div style={{width:8,height:8,borderRadius:"50%",background:team?.color,flexShrink:0}}/>
                          <div style={{flex:1}}>
                            <span style={{fontWeight:700,fontSize:13,color:"#E2E8F0"}}>{p.name}</span>
                            <span style={{fontSize:12,color:C.muted,marginLeft:8}}>{team?.name}</span>
                            <span style={{fontSize:12,color:p.daysOn>14?C.red:"#64748B",marginLeft:8}}>{p.daysOn}d unpaid</span>
                            {p.email&&<div style={{fontSize:11,color:C.muted,marginTop:2}}>{p.email}</div>}
                          </div>
                          <div style={{display:"flex",gap:6}}>
                            <button style={b("ghost",true)} onClick={()=>setReminderPreview(reminderPreview?.player?.id===p.id?null:{player:p,text:msg})}>
                              {isPreview?"▲ Hide":"▼ Preview"}
                            </button>
                            <button style={b("primary",true)} onClick={()=>{
                              navigator.clipboard.writeText(msg);
                              toast$(`Message copied for ${p.name}`);
                            }}>📋 Copy</button>
                          </div>
                        </div>
                        {isPreview&&(
                          <div style={{padding:"14px 16px",background:"#0d1120"}}>
                            <div style={{fontSize:11,fontWeight:700,color:C.muted,marginBottom:8}}>PREVIEW — paste into text or email</div>
                            <pre style={{fontSize:12,color:"#CBD5E1",whiteSpace:"pre-wrap",lineHeight:1.8,fontFamily:"inherit",background:C.faint,padding:14,borderRadius:10}}>{msg}</pre>
                            {p.email&&(
                              <a href={`mailto:${p.email}?subject=Registration Payment Reminder — ${team?.name}&body=${encodeURIComponent(msg)}`}
                                style={{display:"inline-flex",alignItems:"center",gap:6,marginTop:10,...b("ghost",true),textDecoration:"none",fontSize:12}}>
                                ✉ Open in Email App
                              </a>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })()}

        {/* PAYMENTS */}
        {view==="payments"&&(
          <div className="fade">
            <div style={{fontFamily:"'Syne',sans-serif",fontSize:24,fontWeight:800,color:"#F1F5F9",marginBottom:20}}>Payment History</div>
            <div style={card}>
              <table>
                <thead><tr><th style={th}>Player</th><th style={th}>Team</th><th style={th}>Amount</th><th style={th}>Method</th><th style={th}>Date</th><th style={th}>Zeffy Ref</th></tr></thead>
                <tbody>
                  {[...data.payments].sort((a,b)=>new Date(b.date)-new Date(a.date)).map(pay=>{
                    const player=data.players.find(p=>p.id===pay.playerId);
                    const team=player?teamMap[player.teamId]:null;
                    return(<tr key={pay.id}>
                      <td style={{...td,fontWeight:600,color:"#E2E8F0"}}>{player?.name||"Unknown"}</td>
                      <td style={td}><span style={{display:"inline-flex",alignItems:"center",gap:6}}><span style={{width:7,height:7,borderRadius:"50%",background:team?.color,display:"inline-block"}}/><span style={{color:"#94A3B8",fontSize:12}}>{team?.name}</span></span></td>
                      <td style={{...td,fontWeight:700,color:C.green}}>{fmt(pay.amount)}</td>
                      <td style={td}><span style={{padding:"3px 9px",borderRadius:99,fontSize:11,fontWeight:600,background:pay.method==="Zeffy"?"#0c2444":"#052e16",color:pay.method==="Zeffy"?"#93c5fd":"#4ade80"}}>{pay.method}</span></td>
                      <td style={{...td,color:C.muted}}>{pay.date}</td>
                      <td style={{...td,fontFamily:"monospace",fontSize:11,color:"#374151"}}>{pay.zeffyRef||"—"}</td>
                    </tr>);
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* ══ ANNOUNCEMENTS ══ */}
        {view==="announce"&&(
          <div className="fade">
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:20}}>
              <div>
                <div style={{fontFamily:"'Syne',sans-serif",fontSize:24,fontWeight:800,color:"#F1F5F9"}}>Announcements</div>
                <div style={{fontSize:12,color:C.muted,marginTop:3}}>Parents see these on their portal home screen</div>
              </div>
              <button style={b("primary")} onClick={()=>{setForm({annTeam:"",annTitle:"",annBody:"",annPinned:false});setModal("addAnnouncement");}}>+ New</button>
            </div>
            <div style={{display:"flex",flexDirection:"column",gap:12}}>
              {[...(data.announcements||[])].sort((a,b)=>{if(a.pinned&&!b.pinned)return -1;if(!a.pinned&&b.pinned)return 1;return new Date(b.date)-new Date(a.date);}).map(a=>{
                const team=a.teamId?teamMap[a.teamId]:null;
                return(
                  <div key={a.id} style={{...card,padding:20,borderLeft:`3px solid ${team?.color||C.blue}`}}>
                    <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",marginBottom:8}}>
                      <div style={{flex:1}}>
                        <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:4}}>
                          {a.pinned&&<span style={{fontSize:10,background:C.blue,color:"#fff",borderRadius:4,padding:"1px 7px",fontWeight:700}}>📌 PINNED</span>}
                          <span style={{fontWeight:700,fontSize:14,color:"#E2E8F0"}}>{a.title}</span>
                        </div>
                        <div style={{fontSize:11,color:C.muted,marginBottom:8}}>
                          {team?<span style={{display:"inline-flex",alignItems:"center",gap:5}}><span style={{width:6,height:6,borderRadius:"50%",background:team.color,display:"inline-block"}}/>{team.name}</span>:<span>📢 All teams</span>}
                          <span style={{marginLeft:10}}>{a.date}</span>
                        </div>
                        <div style={{fontSize:13,color:"#94A3B8",lineHeight:1.7}}>{a.body}</div>
                      </div>
                      <div style={{display:"flex",gap:6,marginLeft:12,flexShrink:0}}>
                        <button style={b(a.pinned?"primary":"ghost",true)} onClick={()=>setData(p=>({...p,announcements:p.announcements.map(x=>x.id===a.id?{...x,pinned:!x.pinned}:x)}))}>
                          {a.pinned?"📌 Unpin":"📌 Pin"}
                        </button>
                        <button style={b("red",true)} onClick={()=>setData(p=>({...p,announcements:p.announcements.filter(x=>x.id!==a.id)}))}>✕</button>
                      </div>
                    </div>
                  </div>
                );
              })}
              {(!data.announcements||data.announcements.length===0)&&<div style={{...card,padding:32,textAlign:"center",color:C.muted}}>No announcements yet. Create one to notify parents.</div>}
            </div>
          </div>
        )}

        {/* ══ GEAR & SIZING ══ */}
        {view==="gear"&&(
          <div className="fade">
            <div style={{marginBottom:20}}>
              <div style={{fontFamily:"'Syne',sans-serif",fontSize:24,fontWeight:800,color:"#F1F5F9"}}>Gear & Jersey Sizing</div>
              <div style={{fontSize:12,color:C.muted,marginTop:3}}>Submitted by parents through their portal</div>
            </div>
            {/* Per-team gear tables */}
            {sTeams.map(team=>{
              const players=sPlayers.filter(p=>p.teamId===team.id);
              const submitted=players.filter(p=>p.gear?.submitted);
              const pending=players.filter(p=>!p.gear?.submitted);
              return(
                <div key={team.id} style={{...card,marginBottom:16,overflow:"hidden"}}>
                  <div style={{padding:"14px 20px",background:"#0d1020",borderBottom:`1px solid ${C.border}`,display:"flex",justifyContent:"space-between",alignItems:"center"}}>
                    <div style={{display:"flex",alignItems:"center",gap:10}}>
                      <div style={{width:10,height:10,borderRadius:"50%",background:team.color}}/>
                      <span style={{fontWeight:700,fontSize:14,color:"#CBD5E1"}}>{team.name}</span>
                      <span style={{fontSize:12,color:C.muted}}>{submitted.length}/{players.length} submitted</span>
                    </div>
                    <button style={b("ghost",true)} onClick={()=>{
                      const rows=[["Player","Jersey","Shorts","Shoe","Number"],
                        ...submitted.map(p=>[p.name,p.gear?.jerseySize||"",p.gear?.shortSize||"",p.gear?.shoeSize||"",p.gear?.number||""])];
                      const csv=rows.map(r=>r.join(",")).join("\n");
                      const blob=new Blob([csv],{type:"text/csv"});
                      const url=URL.createObjectURL(blob);
                      const a=document.createElement("a");a.href=url;a.download=`${team.name}_gear_sizes.csv`;a.click();
                      URL.revokeObjectURL(url);
                      toast$("Gear CSV downloaded!");
                    }}>⬇ Export CSV</button>
                  </div>
                  {submitted.length>0&&(
                    <table>
                      <thead><tr><th style={th}>Player</th><th style={th}>Jersey</th><th style={th}>Shorts</th><th style={th}>Shoe</th><th style={th}>Number</th></tr></thead>
                      <tbody>
                        {submitted.map(p=>(
                          <tr key={p.id}>
                            <td style={{...td,fontWeight:600,color:"#E2E8F0"}}>{p.name}</td>
                            <td style={{...td,fontWeight:700,color:"#93c5fd"}}>{p.gear?.jerseySize||"—"}</td>
                            <td style={td}>{p.gear?.shortSize||"—"}</td>
                            <td style={td}>{p.gear?.shoeSize||"—"}</td>
                            <td style={td}>{p.gear?.number||"—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                  {pending.length>0&&(
                    <div style={{padding:"12px 16px",background:"#1c0a0a",borderTop:submitted.length>0?`1px solid ${C.border}`:"none"}}>
                      <div style={{fontSize:11,fontWeight:700,color:"#fca5a5",marginBottom:6}}>⏳ Pending ({pending.length})</div>
                      <div style={{display:"flex",flexWrap:"wrap",gap:6}}>
                        {pending.map(p=><span key={p.id} style={{fontSize:12,color:"#f87171",background:"#1c0a0a",border:"1px solid #7f1d1d",borderRadius:6,padding:"3px 10px"}}>{p.name}</span>)}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* SETTINGS */}
        {view==="settings"&&(
          <div className="fade" style={{maxWidth:560}}>
            <div style={{fontFamily:"'Syne',sans-serif",fontSize:24,fontWeight:800,color:"#F1F5F9",marginBottom:22}}>Settings</div>
            <div style={{...card,padding:24,marginBottom:14}}>
              <div style={{fontWeight:700,fontSize:14,color:"#CBD5E1",marginBottom:12}}>📁 Google Drive</div>
              <div style={{padding:"14px 16px",background:"#052e16",borderRadius:10,border:"1px solid #14532d",marginBottom:12}}>
                <div style={{color:"#4ade80",fontWeight:700,fontSize:13}}>✓ Connected — kyle@playmanakoa.org</div>
                <div style={{color:"#166534",fontSize:12,marginTop:4}}>Folders created and ready:</div>
                <div style={{marginTop:8,display:"flex",flexDirection:"column",gap:4}}>
                  {[
                  ["PayTrack (root)",         DRIVE_FOLDERS.root,     DRIVE_FOLDERS.root],
                  ["Receipts",                DRIVE_FOLDERS.receipts, DRIVE_FOLDERS.receipts],
                  ["Receipts / 2026",         "18_nbi9VAqui9_H46YDARoyPEqby3MS0b", "18_nbi9VAqui9_H46YDARoyPEqby3MS0b"],
                  ["Receipts / 2026 / 04-April", "1zPpBEx2F-3EAltf4xHGI1ik2cylB00BK", "1zPpBEx2F-3EAltf4xHGI1ik2cylB00BK"],
                  ["Receipts / 2026 / 05-May",   "1Tu8R1xnJlX-4FMYot1z-INtbHpD8o_HO", "1Tu8R1xnJlX-4FMYot1z-INtbHpD8o_HO"],
                  ["Tax Exports",             DRIVE_FOLDERS.exports,  DRIVE_FOLDERS.exports],
                ].map(([name,,id])=>(
                    <div key={id} style={{display:"flex",justifyContent:"space-between",alignItems:"center",fontSize:12}}>
                      <span style={{color:"#86efac"}}>📂 {name}</span>
                      <a href={`https://drive.google.com/drive/folders/${id}`} target="_blank" rel="noopener noreferrer" style={{color:"#166534"}}>Open ↗</a>
                    </div>
                  ))}
                </div>
              </div>
            </div>
            <div style={{...card,padding:24,marginBottom:14,border:"1px solid #7f1d1d"}}>
              <div style={{fontWeight:700,fontSize:14,color:"#fca5a5",marginBottom:4}}>⚠ Data & Storage</div>
              <p style={{fontSize:12,color:C.muted,marginBottom:14,lineHeight:1.7}}>
                All your data auto-saves to this browser's persistent storage after every change — players, payments, expenses, events, receipts, everything. You never need to manually save.
              </p>
              <div style={{padding:"10px 14px",background:"#052e16",borderRadius:10,border:"1px solid #14532d",fontSize:12,color:"#166534",marginBottom:14}}>
                ✓ Auto-save is active — data persists between sessions
              </div>
              <button style={{...b("red",true),fontSize:12}} onClick={()=>{
                if(window.confirm("Reset ALL data to defaults? This cannot be undone.")) {
                  localStorage.removeItem("paytrack_data");
                  window.location.reload();
                }
              }}>
                🗑 Reset All Data to Defaults
              </button>
            </div>
            <div style={{...card,padding:24,marginBottom:14}}>
              <div style={{fontWeight:700,fontSize:14,color:"#CBD5E1",marginBottom:4}}>🔐 Admin PIN</div>
              <p style={{fontSize:12,color:C.muted,marginBottom:10,lineHeight:1.7}}>
                The current PIN is set in the dashboard code as <code style={{color:"#93c5fd",fontSize:12}}>ADMIN_PIN</code> near the top of the file. Change it to any number you want. The PIN protects this admin dashboard — parent portal links are always public and PIN-free.
              </p>
              <div style={{padding:"10px 14px",background:"#0c1a2e",borderRadius:10,border:"1px solid #1e3a6e",fontSize:12,color:"#475569"}}>
                Current PIN: <code style={{color:"#93c5fd"}}>{ADMIN_PIN}</code> · Session stays unlocked until you click "Lock Dashboard" in the sidebar or close the browser tab.
              </div>
            </div>
            <div style={{...card,padding:24,marginBottom:14}}>
              <div style={{fontWeight:700,fontSize:14,color:"#CBD5E1",marginBottom:4}}>🔑 Zeffy — Payment Form</div>
              <p style={{fontSize:12,color:C.muted,marginBottom:14,lineHeight:1.7}}>
                Paste your Zeffy registration form URL below. Find it in <strong style={{color:"#93C5FD"}}>Zeffy → your form → Share</strong>. This is the link parents will land on when they click "Pay Now" in their portal.
              </p>
              <input style={{...inp,fontFamily:"monospace",fontSize:12}} defaultValue={ZEFFY_FORM_URL.includes("YOUR-FORM-ID") ? "" : ZEFFY_FORM_URL} placeholder="https://www.zeffy.com/en-US/ticketing/your-form-id"/>
              <div style={{marginTop:10,padding:"10px 14px",background:"#052e16",borderRadius:10,fontSize:12,color:"#166534"}}>
                💡 Once set, parents who click "Pay Now" land directly on your Zeffy form with their name and amount pre-filled.
              </div>
            </div>
            <div style={{...card,padding:24}}>
              <div style={{fontWeight:700,fontSize:14,color:"#CBD5E1",marginBottom:12}}>📅 Seasons</div>
              {data.seasons.map(s=>(
                <div key={s.id} style={{display:"flex",alignItems:"center",gap:8,padding:"10px 12px",background:C.bg,borderRadius:10,marginBottom:8}}>
                  {s.id===season&&<span style={{fontSize:10,background:C.blue,color:"#fff",borderRadius:4,padding:"2px 6px",fontWeight:700,flexShrink:0}}>ACTIVE</span>}
                  <span style={{fontSize:13,color:s.id===season?"#93C5FD":C.muted,fontWeight:s.id===season?700:400,flex:1}}>{s.label}</span>
                  <div style={{display:"flex",gap:5,flexShrink:0}}>
                    {s.id!==season&&<button style={b("ghost",true)} onClick={()=>setData(p=>({...p,activeSeason:s.id}))}>Switch</button>}
                    <button style={b("ghost",true)} onClick={()=>{setForm({editSeasonId:s.id,newSeasonLabel:s.label});setModal("newSeason");}}>✏ Rename</button>
                    {data.seasons.length>1&&<button style={b("red",true)} onClick={()=>deleteSeason(s.id)}>🗑</button>}
                  </div>
                </div>
              ))}
              <button style={{...b("ghost"),marginTop:8,width:"100%"}} onClick={()=>{setForm({});setModal("newSeason");}}>+ New Season</button>
            </div>
          </div>
        )}
      </div>

      {/* MODALS */}
      {modal==="addAnnouncement"&&<Modal onClose={()=>setModal(null)}>
        <div style={{fontFamily:"'Syne',sans-serif",fontWeight:800,fontSize:17,color:"#F1F5F9",marginBottom:20}}>New Announcement</div>
        <div style={{display:"flex",flexDirection:"column",gap:12}}>
          <div><label style={lbl}>Title *</label><input style={inp} placeholder="Practice cancelled, Tournament info…" value={form.annTitle||""} onChange={e=>setForm(f=>({...f,annTitle:e.target.value}))}/></div>
          <div><label style={lbl}>Message *</label><textarea style={{...inp,minHeight:100}} placeholder="Write your announcement here…" value={form.annBody||""} onChange={e=>setForm(f=>({...f,annBody:e.target.value}))}/></div>
          <div><label style={lbl}>Send to</label>
            <select style={inp} value={form.annTeam||""} onChange={e=>setForm(f=>({...f,annTeam:e.target.value}))}>
              <option value="">📢 All Teams</option>
              {sTeams.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </div>
          <label style={{display:"flex",alignItems:"center",gap:8,fontSize:13,color:"#CBD5E1",cursor:"pointer"}}>
            <input type="checkbox" checked={!!form.annPinned} onChange={e=>setForm(f=>({...f,annPinned:e.target.checked}))} style={{accentColor:C.blue}}/>
            📌 Pin to top of parent portal
          </label>
        </div>
        <div style={{display:"flex",gap:10,marginTop:20,justifyContent:"flex-end"}}>
          <button style={b("ghost")} onClick={()=>setModal(null)}>Cancel</button>
          <button style={b("primary")} onClick={()=>{
            if(!form.annTitle||!form.annBody){toast$("Title and message required","error");return;}
            setData(p=>({...p,announcements:[...(p.announcements||[]),{id:Date.now(),teamId:form.annTeam?Number(form.annTeam):null,title:form.annTitle,body:form.annBody,date:today(),pinned:!!form.annPinned}]}));
            setForm({});setModal(null);toast$("Announcement posted!");
          }}>Post Announcement</button>
        </div>
      </Modal>}

      {modal==="markPaid"&&(()=>{
        const player = data.players.find(p=>p.id===form.markId);
        const team   = player ? teamMap[player.teamId] : null;
        const fullFee = team?.fee || 0;
        const existingPayments = data.payments.filter(p=>p.playerId===form.markId);
        const totalPaid = existingPayments.reduce((s,p)=>s+Number(p.amount),0);
        const remaining = fullFee - totalPaid;
        const payType = form.payType || "full";
        return (
          <Modal onClose={()=>setModal(null)}>
            <div style={{fontFamily:"'Syne',sans-serif",fontWeight:800,fontSize:17,color:"#F1F5F9",marginBottom:4}}>Record Payment</div>
            <div style={{fontSize:12,color:C.muted,marginBottom:16}}>
              {player?.name} · <span style={{color:"#F1F5F9"}}>{fmt(fullFee)} total</span>
              {totalPaid>0&&<span style={{color:"#F59E0B",marginLeft:8}}>{fmt(totalPaid)} paid · {fmt(remaining)} remaining</span>}
            </div>

            {/* Payment type selector */}
            <div style={{display:"flex",gap:8,marginBottom:16}}>
              {[["full","Full Payment"],["partial","Partial"],["plan","Payment Plan"]].map(([val,label])=>(
                <button key={val} style={{flex:1,border:"none",borderRadius:8,padding:"8px 4px",fontSize:11,fontWeight:700,cursor:"pointer",fontFamily:"inherit",
                  background:payType===val?"#2563EB":"#1A2130",color:payType===val?"#fff":"#94A3B8"}}
                  onClick={()=>setForm(f=>({...f,payType:val,payAmount:val==="full"?remaining:f.payAmount}))}>
                  {label}
                </button>
              ))}
            </div>

            {/* Amount field for partial/plan */}
            {(payType==="partial"||payType==="plan")&&(
              <div style={{marginBottom:14}}>
                <label style={lbl}>Amount to record now ($)</label>
                <input style={inp} type="number" placeholder={`Max ${remaining}`}
                  value={form.payAmount||""} onChange={e=>setForm(f=>({...f,payAmount:e.target.value}))}/>
                {payType==="plan"&&(
                  <div style={{marginTop:8}}>
                    <label style={lbl}>Payment plan note (optional)</label>
                    <input style={inp} placeholder="e.g. $50/month, 3 installments" value={form.planNote||""}
                      onChange={e=>setForm(f=>({...f,planNote:e.target.value}))}/>
                  </div>
                )}
                <div style={{fontSize:11,color:C.muted,marginTop:6}}>
                  After this: {fmt(remaining - Number(form.payAmount||0))} will remain outstanding
                </div>
              </div>
            )}

            {/* Method buttons */}
            <div style={{display:"flex",flexDirection:"column",gap:8}}>
              {["Cash","Check","Venmo","Zelle","Zeffy","Other"].map(m=>(
                <button key={m} style={{...b("ghost"),textAlign:"left",fontSize:13,padding:"11px 16px",display:"flex",alignItems:"center",gap:10}}
                  onClick={()=>{
                    const amt = payType==="full" ? remaining : Number(form.payAmount||0);
                    if((payType==="partial"||payType==="plan") && (!amt || amt<=0)) { toast$("Enter an amount first","error"); return; }
                    const note = payType==="plan" ? ` [Plan: ${form.planNote||""}]` : payType==="partial" ? " [Partial]" : "";
                    markPaid(form.markId, m+note, amt);
                  }}>
                  <span>{{"Cash":"💵","Check":"📝","Venmo":"📱","Zelle":"🏦","Zeffy":"🌐","Other":"💳"}[m]}</span>
                  <span>{m}</span>
                  {payType==="full"&&<span style={{marginLeft:"auto",color:"#4ade80",fontWeight:700}}>{fmt(remaining)}</span>}
                </button>
              ))}
            </div>
            <button style={{...b("ghost"),width:"100%",marginTop:12}} onClick={()=>setModal(null)}>Cancel</button>
          </Modal>
        );
      })()}


      {modal==="addExpense"&&<Modal onClose={()=>setModal(null)}>
        <div style={{fontFamily:"'Syne',sans-serif",fontWeight:800,fontSize:17,color:"#F1F5F9",marginBottom:20}}>Log Expense</div>
        <div style={{display:"flex",flexDirection:"column",gap:12}}>
          <div><label style={lbl}>Description *</label><input style={inp} placeholder="Court rental, uniforms…" value={form.expLabel||""} onChange={e=>setForm(f=>({...f,expLabel:e.target.value}))}/></div>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10}}>
            <div><label style={lbl}>Amount ($) *</label><input style={inp} type="number" placeholder="0" value={form.expAmount||""} onChange={e=>setForm(f=>({...f,expAmount:e.target.value}))}/></div>
            <div><label style={lbl}>Date</label><input style={inp} type="date" value={form.expDate||today()} onChange={e=>setForm(f=>({...f,expDate:e.target.value}))}/></div>
          </div>
          <div><label style={lbl}>Category</label><select style={inp} value={form.expCat||"Other"} onChange={e=>setForm(f=>({...f,expCat:e.target.value}))}>{TAX_CATS.map(c=><option key={c}>{c}</option>)}</select></div>
          <div><label style={lbl}>Team</label><select style={inp} value={form.expTeam||""} onChange={e=>setForm(f=>({...f,expTeam:e.target.value}))}><option value="">General / All teams</option>{sTeams.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></div>
          <div style={{padding:"10px 14px",background:"#052e16",borderRadius:10,fontSize:12,color:"#166534"}}>💡 Attach the receipt photo after saving — click 📎 in the expense row.</div>
        </div>
        <div style={{display:"flex",gap:10,marginTop:20,justifyContent:"flex-end"}}>
          <button style={b("ghost")} onClick={()=>setModal(null)}>Cancel</button>
          <button style={b("primary")} onClick={addExpense}>Log Expense</button>
        </div>
      </Modal>}

      {/* EVENT DETAIL / BOOKING MODAL */}
      {selectedEvent&&(()=>{
        const e = data.events.find(ev=>ev.id===selectedEvent.id)||selectedEvent;
        const team = teamMap[e.teamId];
        return(
          <Modal onClose={()=>setSelectedEvent(null)}>
            <div style={{borderLeft:`4px solid ${team?.color||C.blue}`,paddingLeft:14,marginBottom:20}}>
              <div style={{fontFamily:"'Syne',sans-serif",fontWeight:800,fontSize:17,color:"#F1F5F9"}}>{e.title}</div>
              <div style={{fontSize:12,color:C.muted,marginTop:3,display:"flex",gap:10,flexWrap:"wrap"}}>
                <span style={{display:"inline-flex",alignItems:"center",gap:5}}><span style={{width:7,height:7,borderRadius:"50%",background:team?.color,display:"inline-block"}}/>{team?.name}</span>
                <span>{e.date}</span>
                {e.time&&<span>🕐 {e.time}{e.endTime?`–${e.endTime}`:""}</span>}
              </div>
            </div>

            {/* Venue */}
            <div style={{marginBottom:16}}>
              <label style={lbl}>📍 Venue / Location</label>
              <input style={inp} defaultValue={e.location} id="evt-location" placeholder="Rec Center Court A…"/>
            </div>

            {/* Booking status */}
            <div style={{background:C.faint,borderRadius:12,padding:16,marginBottom:16}}>
              <div style={{fontSize:11,fontWeight:700,color:C.muted,marginBottom:12,letterSpacing:"0.06em"}}>BOOKING STATUS</div>
              <div style={{display:"flex",gap:10,marginBottom:12}}>
                <button style={{...b(e.booked?"green":"ghost"),flex:1,fontSize:12}} onClick={()=>toggleBooked(e.id)}>
                  {e.booked?"✓ Booked":"○ Not Booked Yet"}
                </button>
                <button style={{...b(e.bookingPaid?"green":"ghost"),flex:1,fontSize:12,opacity:e.booked?1:0.4}} onClick={()=>e.booked&&toggleBookingPaid(e.id)}>
                  {e.bookingPaid?"✓ Venue Paid":"○ Venue Unpaid"}
                </button>
              </div>
              <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10,marginBottom:10}}>
                <div>
                  <label style={lbl}>Booking Cost ($)</label>
                  <input style={inp} type="number" defaultValue={e.bookingCost||""} id="evt-cost" placeholder="0"/>
                </div>
                <div>
                  <label style={lbl}>Booking Ref / Invoice #</label>
                  <input style={inp} defaultValue={e.bookingRef||""} id="evt-ref" placeholder="RC-2041"/>
                </div>
              </div>
              <div>
                <label style={lbl}>Booking Notes</label>
                <input style={inp} defaultValue={e.bookingNotes||""} id="evt-bnotes" placeholder="Paid by card, invoice pending…"/>
              </div>
            </div>

            {/* Event notes */}
            <div style={{marginBottom:16}}>
              <label style={lbl}>Event Notes</label>
              <textarea style={{...inp,minHeight:56}} defaultValue={e.notes||""} id="evt-notes" placeholder="Arrive early, bring water…"/>
            </div>

            <div style={{display:"flex",gap:8,justifyContent:"space-between"}}>
              <button style={b("red",true)} onClick={()=>deleteEvent(e.id)}>Delete Event</button>
              <div style={{display:"flex",gap:8}}>
                <button style={b("ghost")} onClick={()=>setSelectedEvent(null)}>Cancel</button>
                <button style={b("primary")} onClick={()=>{
                  saveEventBooking(e.id, {
                    location:   document.getElementById("evt-location")?.value || e.location,
                    bookingCost:Number(document.getElementById("evt-cost")?.value||0),
                    bookingRef: document.getElementById("evt-ref")?.value || "",
                    bookingNotes:document.getElementById("evt-bnotes")?.value || "",
                    notes:      document.getElementById("evt-notes")?.value || "",
                  });
                }}>Save</button>
              </div>
            </div>
          </Modal>
        );
      })()}

      {modal==="addEvent"&&<Modal onClose={()=>setModal(null)}>
        <div style={{fontFamily:"'Syne',sans-serif",fontWeight:800,fontSize:17,color:"#F1F5F9",marginBottom:20}}>Add Event</div>
        <div style={{display:"flex",flexDirection:"column",gap:12}}>
          <div><label style={lbl}>Title *</label><input style={inp} placeholder="Practice, Tournament…" value={form.evtTitle||""} onChange={e=>setForm(f=>({...f,evtTitle:e.target.value}))}/></div>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10}}>
            <div><label style={lbl}>Team *</label><select style={inp} value={form.evtTeam||""} onChange={e=>setForm(f=>({...f,evtTeam:e.target.value}))}><option value="">Select…</option>{sTeams.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></div>
            <div><label style={lbl}>Type</label><select style={inp} value={form.evtType||"Practice"} onChange={e=>setForm(f=>({...f,evtType:e.target.value}))}><option>Practice</option><option>Tournament</option></select></div>
          </div>
          <div><label style={lbl}>Date *</label><input style={inp} type="date" value={form.evtDate||""} onChange={e=>setForm(f=>({...f,evtDate:e.target.value}))}/></div>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10}}>
            <div><label style={lbl}>Start Time</label><input style={inp} type="time" value={form.evtTime||""} onChange={e=>setForm(f=>({...f,evtTime:e.target.value}))}/></div>
            <div><label style={lbl}>End Time</label><input style={inp} type="time" value={form.evtEndTime||""} onChange={e=>setForm(f=>({...f,evtEndTime:e.target.value}))}/></div>
          </div>
          <div><label style={lbl}>Location / Venue</label>
            <input style={inp} list="venue-list" placeholder="Rec Center Court A…" value={form.evtLocation||""} onChange={e=>setForm(f=>({...f,evtLocation:e.target.value}))}/>
            <datalist id="venue-list">{(data.venues||[]).map(v=><option key={v.id} value={v.name}/>)}</datalist>
          </div>
          <div style={{background:C.faint,borderRadius:10,padding:14}}>
            <div style={{fontSize:11,fontWeight:700,color:C.muted,marginBottom:10,letterSpacing:"0.06em"}}>BOOKING</div>
            <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10,marginBottom:10}}>
              <div><label style={lbl}>Venue Cost ($)</label><input style={inp} type="number" placeholder="0" value={form.evtCost||""} onChange={e=>setForm(f=>({...f,evtCost:e.target.value}))}/></div>
              <div><label style={lbl}>Booking Ref</label><input style={inp} placeholder="RC-2041" value={form.evtRef||""} onChange={e=>setForm(f=>({...f,evtRef:e.target.value}))}/></div>
            </div>
            <div style={{display:"flex",gap:10}}>
              <label style={{display:"flex",alignItems:"center",gap:7,fontSize:12,color:"#CBD5E1",cursor:"pointer"}}>
                <input type="checkbox" checked={!!form.evtBooked} onChange={e=>setForm(f=>({...f,evtBooked:e.target.checked}))} style={{accentColor:C.blue}}/>
                Venue booked
              </label>
              <label style={{display:"flex",alignItems:"center",gap:7,fontSize:12,color:"#CBD5E1",cursor:"pointer"}}>
                <input type="checkbox" checked={!!form.evtBookingPaid} onChange={e=>setForm(f=>({...f,evtBookingPaid:e.target.checked}))} style={{accentColor:C.green}}/>
                Venue paid
              </label>
            </div>
          </div>
          <div><label style={lbl}>Notes</label><textarea style={{...inp,minHeight:52}} placeholder="Arrive early…" value={form.evtNotes||""} onChange={e=>setForm(f=>({...f,evtNotes:e.target.value}))}/></div>
        </div>
        <div style={{display:"flex",gap:10,marginTop:20,justifyContent:"flex-end"}}>
          <button style={b("ghost")} onClick={()=>setModal(null)}>Cancel</button>
          <button style={b("primary")} onClick={addEvent}>Add Event</button>
        </div>
      </Modal>}

      {modal==="addTeam"&&<Modal onClose={()=>setModal(null)}>
        <div style={{fontFamily:"'Syne',sans-serif",fontWeight:800,fontSize:17,color:"#F1F5F9",marginBottom:20}}>{form.editTeamId?"Edit Team":"New Team"}</div>
        <div style={{display:"flex",flexDirection:"column",gap:12}}>
          <div><label style={lbl}>Team Name *</label><input style={inp} placeholder="Spike Force 14U" value={form.tName||""} onChange={e=>setForm(f=>({...f,tName:e.target.value}))}/></div>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10}}>
            <div><label style={lbl}>Sport</label><select style={inp} value={form.tSport||""} onChange={e=>setForm(f=>({...f,tSport:e.target.value}))}><option value="">Select…</option>{Object.keys(SPORT_ICONS).map(s=><option key={s}>{s}</option>)}</select></div>
            <div><label style={lbl}>Fee ($) *</label><input style={inp} type="number" placeholder="150" value={form.tFee||""} onChange={e=>setForm(f=>({...f,tFee:e.target.value}))}/></div>
          </div>
          <div><label style={lbl}>Payment Deadline</label><input style={inp} type="date" value={form.tDeadline||""} onChange={e=>setForm(f=>({...f,tDeadline:e.target.value}))}/></div>
          <div><label style={lbl}>Color</label><div style={{display:"flex",gap:8,flexWrap:"wrap",marginTop:4}}>{COLORS.map(col=><div key={col} onClick={()=>setForm(f=>({...f,tColor:col}))} style={{width:26,height:26,borderRadius:"50%",background:col,cursor:"pointer",border:`3px solid ${form.tColor===col?"#fff":"transparent"}`}}/>)}</div></div>
        </div>
        <div style={{display:"flex",gap:10,marginTop:20,justifyContent:"flex-end"}}>
          <button style={b("ghost")} onClick={()=>setModal(null)}>Cancel</button>
          <button style={b("primary")} onClick={addTeam}>{form.editTeamId?"Save Changes":"Add Team"}</button>
        </div>
      </Modal>}

      {modal==="addPlayer"&&<Modal onClose={()=>setModal(null)}>
        <div style={{fontFamily:"'Syne',sans-serif",fontWeight:800,fontSize:17,color:"#F1F5F9",marginBottom:20}}>New Player</div>
        <div style={{display:"flex",flexDirection:"column",gap:12}}>
          <div><label style={lbl}>Full Name *</label><input style={inp} placeholder="Jane Smith" value={form.pName||""} onChange={e=>setForm(f=>({...f,pName:e.target.value}))}/></div>
          <div><label style={lbl}>Email</label><input style={inp} placeholder="parent@email.com" value={form.pEmail||""} onChange={e=>setForm(f=>({...f,pEmail:e.target.value}))}/></div>
          <div><label style={lbl}>Team *</label><select style={inp} value={form.pTeam||""} onChange={e=>setForm(f=>({...f,pTeam:e.target.value}))}><option value="">Select…</option>{sTeams.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></div>
        </div>
        <div style={{display:"flex",gap:10,marginTop:20,justifyContent:"flex-end"}}>
          <button style={b("ghost")} onClick={()=>setModal(null)}>Cancel</button>
          <button style={b("primary")} onClick={addPlayer}>Add Player</button>
        </div>
      </Modal>}

      {modal==="newSeason"&&<Modal onClose={()=>setModal(null)}>
        <div style={{fontFamily:"'Syne',sans-serif",fontWeight:800,fontSize:17,color:"#F1F5F9",marginBottom:16}}>{form.editSeasonId?"Rename Season":"New Season"}</div>
        <div><label style={lbl}>Season Name</label><input style={inp} placeholder="Fall 2026" value={form.newSeasonLabel||""} onChange={e=>setForm(f=>({...f,newSeasonLabel:e.target.value}))}/></div>
        {!form.editSeasonId&&<p style={{fontSize:12,color:C.muted,marginTop:10,lineHeight:1.6}}>Creates a fresh season. Previous season data stays archived and switchable from the sidebar.</p>}
        <div style={{display:"flex",gap:10,marginTop:20,justifyContent:"flex-end"}}>
          <button style={b("ghost")} onClick={()=>setModal(null)}>Cancel</button>
          <button style={b("primary")} onClick={()=>{
            if(!form.newSeasonLabel){toast$("Enter a name","error");return;}
            if(form.editSeasonId) {
              saveSeason(form.editSeasonId, form.newSeasonLabel);
            } else {
              const id="s"+Date.now();
              setData(p=>({...p,seasons:[...p.seasons,{id,label:form.newSeasonLabel}],activeSeason:id}));
              setModal(null);setForm({});toast$("Season created!");
            }
          }}>{form.editSeasonId?"Save":"Create"}</button>
        </div>
      </Modal>}
    </div>
  );
}

function Modal({children,onClose}){
  return(
    <div style={{position:"fixed",inset:0,background:"rgba(0,0,0,.75)",zIndex:200,display:"flex",alignItems:"center",justifyContent:"center",padding:20}} onClick={onClose}>
      <div style={{background:"#111827",border:"1px solid #1E2535",borderRadius:18,padding:28,width:"100%",maxWidth:480,maxHeight:"90vh",overflowY:"auto",boxShadow:"0 24px 64px rgba(0,0,0,.6)"}} onClick={e=>e.stopPropagation()}>{children}</div>
    </div>
  );
}

function NoteEditor({player,onSave,onCancel}){
  const[val,setVal]=useState(player.note||"");
  return(
    <div style={{display:"flex",gap:6,alignItems:"flex-start"}}>
      <textarea style={{width:170,minHeight:52,padding:"6px 10px",background:"#0B0E17",border:"1.5px solid #2563EB",borderRadius:8,color:"#E2E8F0",fontSize:12,fontFamily:"inherit",resize:"none",outline:"none"}} value={val} onChange={e=>setVal(e.target.value)} autoFocus placeholder="Add a note…"/>
      <div style={{display:"flex",flexDirection:"column",gap:4}}>
        <button style={{border:"none",background:"#059669",color:"#fff",borderRadius:6,padding:"4px 8px",fontSize:11,cursor:"pointer",fontFamily:"inherit"}} onClick={()=>onSave(val)}>✓</button>
        <button style={{border:"none",background:"#1A2130",color:"#94A3B8",borderRadius:6,padding:"4px 8px",fontSize:11,cursor:"pointer",fontFamily:"inherit"}} onClick={onCancel}>✕</button>
      </div>
    </div>
  );
}
