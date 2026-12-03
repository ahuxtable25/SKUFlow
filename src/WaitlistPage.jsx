import { useState, useEffect } from "react";
import { supabase } from "./supabaseClient.js";

const COLORS = {
  bg: "#f4f3f0", sf: "#ffffff", tx: "#0f0f0e", txm: "#5c584f", txd: "#a8a49b",
  ac: "#c0273a", acl: "#faebec", ach: "#a31f30", bdd: "#e5e3dc",
};

/* Founding offer: the first FOUNDING_SPOTS signups. The counter shows the real
   number from waitlist_count() (see skuflow_batch_a.sql) and stays hidden
   if that function isn't available. */
const FOUNDING_SPOTS = 100;

export default function WaitlistPage() {
  const [name,    setName]    = useState("");
  const [email,   setEmail]   = useState("");
  const [loading, setLoading] = useState(false);
  const [status,  setStatus]  = useState(null); // null | "ok" | "duplicate" | "error"
  const [errMsg,  setErrMsg]  = useState("");
  const [count,   setCount]   = useState(null); // real signups, null = unknown
  const [joinedAs, setJoinedAs] = useState(null); // signups before this one

  const loadCount = async () => {
    const { data, error } = await supabase.rpc("waitlist_count");
    if (!error && typeof data === "number") setCount(data);
  };
  useEffect(() => { loadCount(); }, []);

  const spotsLeft = count === null ? null : Math.max(0, FOUNDING_SPOTS - count);
  const soldOut = spotsLeft === 0;

  const submit = async (e) => {
    e.preventDefault();
    if (!email || loading) return;
    setLoading(true);
    setStatus(null);
    const { error } = await supabase.from("waitlist").insert({
      email: email.trim().toLowerCase(),
      name: name.trim() || null,
    });
    setLoading(false);
    if (error) {
      if (error.code === "23505") {
        setStatus("duplicate");
      } else {
        setStatus("error");
        setErrMsg(error.message);
      }
      return;
    }
    setJoinedAs(count);
    setStatus("ok");
    loadCount();
  };

  return (
    <div style={{
      minHeight: "100vh", background: COLORS.bg, fontFamily: "Arial, sans-serif",
      display: "flex", alignItems: "center", justifyContent: "center",
      padding: "24px 16px", boxSizing: "border-box",
    }}>
      <div style={{ width: "100%", maxWidth: 480, textAlign: "center" }}>
        <img src="/skuflow-logo.png" alt="SKUFlow — Reseller OS" width="240" height="80"
          style={{ display: "block", margin: "0 auto 22px", maxWidth: "70%", height: "auto" }} />
        <div style={{ fontSize: 20, color: COLORS.tx, marginBottom: 8, fontWeight: 800, letterSpacing: "-.3px", lineHeight: 1.25 }}>
          The reseller business OS — launching soon.
        </div>
        <div style={{ fontSize: 13.5, color: COLORS.txm, marginBottom: 20, lineHeight: 1.6 }}>
          Track stock, listings and profit across every platform.{" "}
          {soldOut ? (
            <>The 100 founding spots have gone. Join the waitlist and get <strong style={{ color: COLORS.ac }}>1 month of Pro free</strong> after
            launch, then choose Core £7.99, Plus £12.99 or Pro £17.99 a month. Cancel anytime. Export your data anytime.</>
          ) : (
            <><strong style={{ color: COLORS.ac }}>The first 100 on the waitlist get Pro free for 2 months, then £7.99/month, locked in:
            Pro for the price of Core.</strong> After launch, Pro is £17.99. Cancel anytime. Export your data anytime.</>
          )}
        </div>

        <div style={{ display: "inline-block", textAlign: "left", marginBottom: 22 }}>
          {[
            "See dead stock before it costs you",
            "Profit on every item, after fees and costs",
            "Goals, best weeks and what to buy next",
          ].map(t => (
            <div key={t} style={{ display: "flex", alignItems: "center", gap: 9, fontSize: 13, color: COLORS.tx, fontWeight: 700, margin: "7px 0" }}>
              <span style={{
                flex: "none", width: 18, height: 18, borderRadius: "50%", background: COLORS.ac, color: "#fff",
                fontSize: 11, lineHeight: "18px", textAlign: "center",
              }}>✓</span>
              {t}
            </div>
          ))}
        </div>

        <div style={{
          background: COLORS.sf, border: `1px solid ${COLORS.bdd}`, borderRadius: 14,
          padding: "28px 24px", boxShadow: "0 4px 24px rgba(0,0,0,.06)", textAlign: "left",
          borderTop: `4px solid ${COLORS.ac}`,
        }}>
          {status === "ok" ? (
            <div style={{ textAlign: "center", padding: "12px 0" }}>
              <div style={{ fontSize: 28, marginBottom: 10 }}>🎉</div>
              <div style={{ fontSize: 15, fontWeight: 700, color: COLORS.tx, marginBottom: 6 }}>
                You're on the list!
              </div>
              <div style={{ fontSize: 12.5, color: COLORS.txm, lineHeight: 1.6 }}>
                We'll email you as soon as SKUFlow launches.{" "}
                {joinedAs === null
                  ? "The first 100 on the waitlist get Pro free for 2 months, then £7.99/month, locked in."
                  : joinedAs < FOUNDING_SPOTS
                    ? "You've claimed a founding spot: Pro free for 2 months, then £7.99/month, locked in."
                    : "You'll get 1 month of Pro free after launch."}
              </div>
            </div>
          ) : status === "duplicate" ? (
            <div style={{ textAlign: "center", padding: "12px 0" }}>
              <div style={{ fontSize: 28, marginBottom: 10 }}>👋</div>
              <div style={{ fontSize: 15, fontWeight: 700, color: COLORS.tx, marginBottom: 6 }}>
                You're already signed up
              </div>
              <div style={{ fontSize: 12.5, color: COLORS.txm, lineHeight: 1.6 }}>
                That email is already on the waitlist — we've got you covered for launch.
              </div>
            </div>
          ) : (
            <form onSubmit={submit}>
              {status === "error" && (
                <div style={{
                  background: COLORS.acl, color: COLORS.ac, fontSize: 12, padding: "8px 12px",
                  borderRadius: 8, marginBottom: 14,
                }}>{errMsg || "Something went wrong — try again."}</div>
              )}
              <div style={{ marginBottom: 12 }}>
                <label style={{
                  display: "block", fontSize: 10.5, fontWeight: 700, textTransform: "uppercase",
                  letterSpacing: ".4px", color: COLORS.txm, marginBottom: 5,
                }}>Name (optional)</label>
                <input
                  type="text" value={name} onChange={e => setName(e.target.value)}
                  placeholder="Jane Smith"
                  style={{
                    width: "100%", boxSizing: "border-box", background: "#f4f3f0",
                    border: `1px solid ${COLORS.bdd}`, borderRadius: 8, padding: "9px 11px",
                    fontFamily: "Arial, sans-serif", fontSize: 13, outline: "none",
                  }}
                />
              </div>
              <div style={{ marginBottom: 16 }}>
                <label style={{
                  display: "block", fontSize: 10.5, fontWeight: 700, textTransform: "uppercase",
                  letterSpacing: ".4px", color: COLORS.txm, marginBottom: 5,
                }}>Email</label>
                <input
                  type="email" required value={email} onChange={e => setEmail(e.target.value)}
                  placeholder="you@email.com"
                  style={{
                    width: "100%", boxSizing: "border-box", background: "#f4f3f0",
                    border: `1px solid ${COLORS.bdd}`, borderRadius: 8, padding: "9px 11px",
                    fontFamily: "Arial, sans-serif", fontSize: 13, outline: "none",
                  }}
                />
              </div>
              <button type="submit" disabled={loading} style={{
                width: "100%", background: COLORS.ac, color: "#fff", border: "none",
                borderRadius: 8, padding: "11px 0", fontSize: 12.5, fontWeight: 700,
                textTransform: "uppercase", letterSpacing: ".4px", cursor: "pointer",
                opacity: loading ? 0.6 : 1,
              }}>
                {loading ? "Joining…" : soldOut ? "Join the Waitlist" : "Claim my founding spot"}
              </button>
              {spotsLeft > 0 && (
                <div style={{ textAlign: "center", fontSize: 12, fontWeight: 700, color: COLORS.ac, marginTop: 10 }}>
                  {spotsLeft} of {FOUNDING_SPOTS} founding spots left
                </div>
              )}
            </form>
          )}
        </div>

        <div style={{ marginTop: 24 }}>
          <div style={{ fontSize: 10.5, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".6px", color: COLORS.txd, marginBottom: 10 }}>
            One place for
          </div>
          <div style={{ display: "flex", justifyContent: "center", gap: 14 }}>
            {["depop", "vinted", "ebay"].map(n => (
              <img key={n} src={`/logo-${n}.png`} alt={n} width="40" height="40"
                style={{ borderRadius: 10, boxShadow: "0 1px 6px rgba(0,0,0,.12)" }} />
            ))}
          </div>
        </div>

        <div style={{ fontSize: 11, color: COLORS.txd, marginTop: 20 }}>
          Already have an account?{" "}
          <a href="/" style={{ color: COLORS.ac, fontWeight: 700, textDecoration: "none" }}>Sign in</a>
        </div>
      </div>
    </div>
  );
}
