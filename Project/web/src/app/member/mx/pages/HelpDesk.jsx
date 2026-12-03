"use client";
// Help desk answered by MADP's automated support (backend: /api/v1/helpdesk, app/member/helpdesk.js). Used by
// Help.jsx while the help desk is switched on: Help Centre search, Raise a ticket (topic, what it is about, survey,
// message, one screenshot), My tickets, the conversation with "Did this solve it?", the short "which of these?" menu
// and replies. The browser only talks to this panel's backend, which signs the call to MADP. Tickets never ask for
// health details, and MADP is only ever told which response a ticket is about, never the survey's name.
import React from "react";
import { api } from "@/util";
import { useMx, initials } from "../data";
import { Icon, Empty, Field, useToast, apiOk, apiMessage, fmtDate } from "../kit";

const BASE = "/api/v1/helpdesk";
const MAX_CHARS = 1000;
const MAX_IMAGE = 2 * 1024 * 1024;
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const TOPIC_KEYS = { Points: "points", Rewards: "rewards", Surveys: "surveys", Profile: "profile", Account: "account" };
const chipFor = (t) => (t.solved ? "ok" : t.status_label === "Waiting for you" ? "warn" : "info");
const NO_HEALTH = "Please do not include medical details, diagnoses or other health information in a ticket. Describe the problem, and our team will ask for anything else they need.";

/** Whether the help desk is on for this panel: null while asking, then true or false. */
export function useHelpdesk() {
  const [on, setOn] = React.useState(null);
  React.useEffect(() => {
    let live = true;
    api.get(`${BASE}/status`).then((r) => live && setOn(apiOk(r) && r.data?.enabled === true)).catch(() => live && setOn(false));
    return () => { live = false; };
  }, []);
  return on;
}

function readImage(file) {
  return new Promise((resolve, reject) => {
    if (!IMAGE_TYPES.includes(file.type)) return reject(new Error("Please choose a JPG, PNG or WebP image."));
    if (file.size > MAX_IMAGE) return reject(new Error("The screenshot must be 2 MB or less."));
    const r = new FileReader();
    r.onload = () => resolve({ name: file.name, type: file.type, data: String(r.result).split(",")[1] || "" });
    r.onerror = () => reject(new Error("The image could not be read."));
    r.readAsDataURL(file);
  });
}

// ---- Help Centre ------------------------------------------------------------------------------------------------

export function DeskFaq({ topic, compact }) {
  const [q, setQ] = React.useState("");
  const [items, setItems] = React.useState(null);
  const [open, setOpen] = React.useState(null);
  const [voted, setVoted] = React.useState({});
  React.useEffect(() => {
    const t = setTimeout(() => {
      const p = new URLSearchParams({ q, ...(topic ? { topic } : {}) });
      api.get(`${BASE}/faq?${p}`).then((r) => setItems(apiOk(r) ? r.data.articles || [] : []));
    }, 300);
    return () => clearTimeout(t);
  }, [q, topic]);
  const toggle = (a) => {
    const next = open === a.id ? null : a.id;
    setOpen(next);
    if (next) api.post(`${BASE}/faq/${a.id}/view`, {});
  };
  const vote = (id, helpful) => { setVoted((v) => ({ ...v, [id]: true })); api.post(`${BASE}/faq/${id}/feedback`, { helpful }); };
  return (
    <>
      {!compact && (
        <Field label="Search the help centre" id="mx-desk-q">
          <input id="mx-desk-q" className="mx-input" type="search" value={q} onChange={(e) => setQ(e.target.value.slice(0, 200))} placeholder="For example: points not credited, password, survey closed" />
        </Field>
      )}
      <div style={{ marginTop: compact ? 0 : 14 }}>
        {items === null ? <div className="mx-skel" /> : items.length ? items.map((a) => (
          <div className="mx-acc" key={a.id}>
            <button type="button" aria-expanded={open === a.id} aria-controls={`mx-desk-${a.id}`} onClick={() => toggle(a)}>
              <Icon name="help" size={18} />{a.title}<Icon name="chev" size={18} className="chev" />
            </button>
            {open === a.id && (
              <div id={`mx-desk-${a.id}`}>
                <p style={{ whiteSpace: "pre-line" }}>{a.body}</p>
                <div className="mx-row" style={{ marginTop: 10 }}>
                  {voted[a.id] ? <span className="mx-muted small">Thanks for telling us.</span> : (
                    <>
                      <span className="mx-muted small">Did this help?</span>
                      <button type="button" className="mx-btn sm ghost" onClick={() => vote(a.id, true)}>Yes</button>
                      <button type="button" className="mx-btn sm ghost" onClick={() => vote(a.id, false)}>No</button>
                    </>
                  )}
                </div>
              </div>
            )}
          </div>
        )) : !compact && <Empty icon="help" title="No answer matches that search">Try other words, or raise a ticket and we will help.</Empty>}
      </div>
    </>
  );
}

// ---- My tickets -------------------------------------------------------------------------------------------------

export function DeskTickets({ onNew, onOpen }) {
  const [list, setList] = React.useState(null);
  const [error, setError] = React.useState(false);
  React.useEffect(() => {
    api.get(`${BASE}/tickets`).then((r) => { if (apiOk(r)) setList(r.data.tickets || []); else { setError(true); setList([]); } });
  }, []);
  if (list === null) return <div className="mx-skel" />;
  if (error) return <div className="mx-alert bad" role="alert"><Icon name="alert" size={18} />Your tickets could not be loaded right now.</div>;
  if (!list.length) return <Empty icon="ticket" title="No support tickets yet" action={<button type="button" className="mx-btn sm" onClick={onNew}>Raise a ticket</button>}>Ask us about points, rewards, surveys or your account. Most answers arrive within a minute.</Empty>;
  return (
    <>
      <div className="mx-spread" style={{ marginBottom: 14 }}>
        <span className="mx-muted small">{list.length} ticket{list.length === 1 ? "" : "s"}</span>
        <button type="button" className="mx-btn sm" onClick={onNew}><Icon name="plus" size={16} />New ticket</button>
      </div>
      <div className="mx-tablewrap">
        <table className="mx-table stack">
          <thead><tr><th scope="col">Ticket</th><th scope="col">About</th><th scope="col">Updated</th><th scope="col">Status</th><th scope="col"><span className="sr">Open</span></th></tr></thead>
          <tbody>
            {list.map((t) => (
              <tr key={t.ticket_no}>
                <td data-l="Ticket"><b>{t.ticket_no}</b>{t.unread ? <span className="mx-chip info" style={{ marginLeft: 6 }}>{t.unread} new</span> : null}</td>
                <td data-l="About">{t.subject}<br /><span className="mx-muted small">{t.preview}</span></td>
                <td data-l="Updated">{fmtDate(t.updated_at)}</td>
                <td data-l="Status"><span className={`mx-chip ${chipFor(t)}`}>{t.status_label}</span></td>
                <td data-l="Open"><button type="button" className="mx-btn sm ghost" onClick={() => onOpen(t.ticket_no)}>View replies</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

// ---- Raise a ticket ---------------------------------------------------------------------------------------------

export function DeskNew({ onDone, onCancel }) {
  const [meta, setMeta] = React.useState(null);
  const [surveys, setSurveys] = React.useState([]);
  const [category, setCategory] = React.useState("");
  const [sub, setSub] = React.useState("");
  const [surveyRef, setSurveyRef] = React.useState("");
  const [message, setMessage] = React.useState("");
  const [image, setImage] = React.useState(null);
  const [website, setWebsite] = React.useState("");
  const [err, setErr] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const idem = React.useRef(typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `t-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  React.useEffect(() => {
    api.get(`${BASE}/topics`).then((r) => (apiOk(r) ? setMeta(r.data) : setErr(apiMessage(r, "The help desk is not available right now."))));
    api.get(`${BASE}/pickers`).then((r) => apiOk(r) && setSurveys(r.data.surveys || []));
  }, []);
  const topic = meta?.topics?.find((t) => t.category === category);
  const wantsSurvey = meta?.pickers?.survey?.includes(category);
  const submit = async (e) => {
    e.preventDefault();
    if (!category || !sub || (sub === "Other" && !message.trim())) return;
    setBusy(true); setErr("");
    try {
      const r = await api.post(`${BASE}/tickets`, { category, sub_category: sub, survey_ref: wantsSurvey ? surveyRef || null : null, message: message.trim() || null, attachment: image, website }, { headers: { "Idempotency-Key": idem.current } });
      if (apiOk(r)) onDone(r.data.ticket_no);
      else setErr(apiMessage(r, "The ticket could not be sent. Please try again."));
    } catch (x) { setErr("The ticket could not be sent. Please try again."); }
    setBusy(false);
  };
  if (!meta) return err ? <div className="mx-alert bad" role="alert"><Icon name="alert" size={18} />{err}</div> : <div className="mx-skel" />;
  return (
    <form className="mx-form" onSubmit={submit} noValidate>
      <div className="mx-alert"><Icon name="shield" size={18} /><span>{NO_HEALTH}</span></div>
      <div>
        <b>What is it about?</b>
        <div className="mx-filters" role="group" aria-label="Topic" style={{ flexWrap: "wrap", marginTop: 8 }}>
          {meta.topics.map((t) => <button key={t.category} type="button" aria-pressed={category === t.category} onClick={() => { setCategory(t.category); setSub(""); }}>{t.category}</button>)}
        </div>
      </div>
      {topic && (
        <div>
          <b>Which of these fits best?</b>
          <div className="mx-row" style={{ marginTop: 8 }}>
            {topic.sub_categories.map((s) => (
              <button key={s.sub_category} type="button" className={`mx-btn sm ${sub === s.sub_category ? "" : "ghost"}`} aria-pressed={sub === s.sub_category} onClick={() => setSub(s.sub_category)}>{s.label}</button>
            ))}
          </div>
        </div>
      )}
      {topic && TOPIC_KEYS[category] && (
        <div>
          <span className="mx-muted small">These answers may already help:</span>
          <DeskFaq topic={TOPIC_KEYS[category]} compact />
        </div>
      )}
      {sub && wantsSurvey && (
        <Field label="Which survey? (optional)" id="mx-desk-survey">
          <select id="mx-desk-survey" className="mx-input" value={surveyRef} onChange={(e) => setSurveyRef(e.target.value)}>
            <option value="">Not about one survey</option>
            {surveys.map((s) => <option key={s.ref} value={s.ref}>{s.label}{s.at ? ` · ${fmtDate(s.at)}` : ""}</option>)}
          </select>
        </Field>
      )}
      {sub && (
        <>
          <Field label="Tell us what happened" id="mx-desk-msg" hint={`${message.length}/${MAX_CHARS}`}>
            <textarea id="mx-desk-msg" className="mx-input" value={message} onChange={(e) => setMessage(e.target.value.slice(0, MAX_CHARS))} />
          </Field>
          {/* left empty by people; filled in only by bots */}
          <input type="text" name="website" value={website} onChange={(e) => setWebsite(e.target.value)} tabIndex={-1} autoComplete="off" aria-hidden="true" style={{ position: "absolute", left: "-10000px", width: 1, height: 1, opacity: 0 }} />
          <Field label="Screenshot (optional)" id="mx-desk-file" hint={image ? image.name : "One JPG, PNG or WebP image, up to 2 MB."}>
            <input id="mx-desk-file" className="mx-input" type="file" accept={IMAGE_TYPES.join(",")} onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return setImage(null);
              try { setImage(await readImage(f)); setErr(""); } catch (x) { setErr(x.message); e.target.value = ""; }
            }} />
          </Field>
        </>
      )}
      {err && <div className="mx-alert bad" role="alert"><Icon name="alert" size={18} />{err}</div>}
      <div className="mx-row" style={{ justifyContent: "flex-end" }}>
        <button type="button" className="mx-btn ghost" onClick={onCancel}>Cancel</button>
        <button type="submit" className="mx-btn" disabled={busy || !sub || (sub === "Other" && !message.trim())}>{busy ? "Sending…" : "Send"}</button>
      </div>
    </form>
  );
}

// ---- One ticket -------------------------------------------------------------------------------------------------

function Screenshot({ no, id }) {
  const [src, setSrc] = React.useState(null);
  React.useEffect(() => {
    let url;
    const token = typeof window !== "undefined" ? localStorage.getItem("token") : null;
    fetch(`${BASE}/tickets/${encodeURIComponent(no)}/attachments/${id}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => { if (b) { url = URL.createObjectURL(b); setSrc(url); } })
      .catch(() => {});
    return () => url && URL.revokeObjectURL(url);
  }, [no, id]);
  return src ? <img src={src} alt="Your screenshot" style={{ maxWidth: "100%", maxHeight: 240, borderRadius: 10, marginTop: 6 }} /> : null;
}

export function DeskTicket({ no, fresh, onBack }) {
  const { member } = useMx();
  const push = useToast();
  const [t, setT] = React.useState(null);
  const [err, setErr] = React.useState("");
  const [text, setText] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [about, setAbout] = React.useState("");
  const load = React.useCallback(() => {
    api.get(`${BASE}/tickets/${encodeURIComponent(no)}`).then((r) => (apiOk(r) ? setT(r.data) : setErr(apiMessage(r, "This ticket could not be opened."))));
  }, [no]);
  React.useEffect(() => {
    load();
    if (!fresh) return undefined;
    // a new ticket is usually answered within seconds: look again a few times
    const timers = [4000, 10000, 25000].map((ms) => setTimeout(load, ms));
    return () => timers.forEach(clearTimeout);
  }, [load, fresh]);
  const post = async (path, body) => {
    setBusy(true); setErr("");
    let good = false;
    try {
      const r = await api.post(`${BASE}/tickets/${encodeURIComponent(no)}/${path}`, body);
      good = apiOk(r);
      if (!good) setErr(apiMessage(r, "That did not work. Please try again."));
      else load();
    } catch (x) { setErr("That did not work. Please try again."); }
    setBusy(false);
    return good;
  };
  const back = <button type="button" className="mx-btn sm ghost" onClick={onBack}><Icon name="arrow" size={14} style={{ transform: "scaleX(-1)" }} />All tickets</button>;
  if (!t) return <>{back}{err ? <div className="mx-alert bad" role="alert" style={{ marginTop: 12 }}><Icon name="alert" size={18} />{err}</div> : <div className="mx-skel" style={{ marginTop: 12 }} />}</>;
  const c = t.clarify_options;
  const canReply = !t.solved || t.can_reopen;
  return (
    <div className="mx-thread">
      <div className="mx-spread" style={{ marginBottom: 12 }}>{back}<span className={`mx-chip ${chipFor(t)}`}>{t.status_label}</span></div>
      <h2 style={{ fontSize: 18, marginBottom: 10 }}>Ticket {t.ticket_no}</h2>
      {fresh && t.messages.length <= 1 && <div className="mx-alert ok" style={{ marginBottom: 12 }}><Icon name="check" size={18} />Thanks, we have your ticket {t.ticket_no}. Most answers arrive here within a minute.</div>}
      <ol className="mx-bubbles">
        {t.messages.map((m, i) => (
          <li key={m.id} className={m.from === "member" ? "me" : "team"} style={{ "--i": i }}>
            <span className="who">{m.from === "member" ? initials(member) : <Icon name="help" size={16} />}</span>
            <div><b>{m.from === "member" ? "You" : m.author}</b><small>{fmtDate(m.created_at)}</small><p>{m.body}</p>{m.attachment && <Screenshot no={t.ticket_no} id={m.attachment.id} />}</div>
          </li>
        ))}
      </ol>
      {err && <div className="mx-alert bad" role="alert" style={{ marginBottom: 12 }}><Icon name="alert" size={18} />{err}</div>}
      {c?.kind === "intents" && (
        <div style={{ marginBottom: 14 }}>
          <b>Which of these is closest?</b>
          <div className="mx-row" style={{ marginTop: 8 }}>
            {c.options.map((o) => <button key={o.code} type="button" className="mx-btn sm ghost" disabled={busy} onClick={() => post("clarify", { intent_code: o.code })}>{o.label}</button>)}
            <button type="button" className="mx-btn sm ghost" disabled={busy} onClick={() => post("clarify", { intent_code: "OTHER" })}>Something else</button>
          </div>
        </div>
      )}
      {c?.kind === "followup" && (
        <div style={{ marginBottom: 14 }}>
          <b>What is it about?</b>
          <div className="mx-filters" role="group" aria-label="What is it about" style={{ flexWrap: "wrap", marginTop: 8 }}>
            {c.about.map((o) => <button key={o.code} type="button" aria-pressed={about === o.code} onClick={() => setAbout(o.code)}>{o.label}</button>)}
          </div>
          {about && (
            <div style={{ marginTop: 10 }}>
              <b>Did it happen in the last 7 days?</b>
              <div className="mx-row" style={{ marginTop: 8 }}>
                {c.recent.map((o) => <button key={o.code} type="button" className="mx-btn sm ghost" disabled={busy} onClick={() => post("clarify", { intent_code: "OTHER", about, recent: o.code === "yes" })}>{o.label}</button>)}
              </div>
            </div>
          )}
        </div>
      )}
      {t.show_feedback && (
        <div className="mx-alert" style={{ marginBottom: 14, alignItems: "center", flexWrap: "wrap" }}>
          <b>Did this solve your problem?</b>
          <button type="button" className="mx-btn sm" disabled={busy} onClick={async () => (await post("feedback", { solved: true })) && push("Thanks for telling us.")}>Yes</button>
          <button type="button" className="mx-btn sm ghost" disabled={busy} onClick={() => post("feedback", { solved: false })}>No</button>
        </div>
      )}
      {canReply ? (
        <form className="mx-compose" onSubmit={async (e) => { e.preventDefault(); if (text.trim() && (await post("messages", { message: text.trim() }))) setText(""); }}>
          <label className="sr" htmlFor={`mx-desk-reply-${t.ticket_no}`}>Your reply</label>
          <textarea id={`mx-desk-reply-${t.ticket_no}`} className="mx-input" rows={2} value={text} onChange={(e) => setText(e.target.value.slice(0, MAX_CHARS))} placeholder={t.solved ? "Still need help? Reply to reopen this ticket." : "Write a reply…"} />
          <button type="submit" className="mx-btn" disabled={busy || !text.trim()}><Icon name="send" size={16} />{busy ? "Sending…" : "Send"}</button>
        </form>
      ) : <div className="mx-alert"><Icon name="clock" size={18} />This ticket is closed. If you still need help, please raise a new ticket.</div>}
      <p className="mx-muted small" style={{ marginTop: 10 }}>{NO_HEALTH}</p>
    </div>
  );
}
