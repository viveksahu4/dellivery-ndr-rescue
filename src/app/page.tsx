import Link from 'next/link';

export default function HomePage() {
  return (
    <div className="landing">
      <div className="landing-inner">
        <nav className="landing-nav">
          <div className="landing-logo">
            <span className="logo-mark">DN</span>
            Dellivery NDR Rescue
          </div>
          <div className="row">
            <Link href="/chat" className="btn btn-outline btn-sm">
              Customer chat
            </Link>
            <Link href="/ops" className="btn btn-primary btn-sm">
              Open ops console
            </Link>
          </div>
        </nav>

        <header className="landing-hero">
          <div className="eyebrow">Last-mile rescue desk · FDE take-home</div>
          <h1>
            Turn failed COD deliveries into <em>rescued orders</em>.
          </h1>
          <p className="landing-lead">
            One multilingual WhatsApp-style agent for every NDR. It understands the failure reason, talks
            to the customer in their language, confirms the next step, writes it back to the TMS
            idempotently, and hands silent chats to a human before the parcel is returned to the brand.
          </p>
          <div className="landing-cta">
            <Link href="/ops" className="btn btn-primary">
              Open ops console →
            </Link>
            <Link href="/chat" className="btn btn-outline">
              Try the customer chat
            </Link>
            <Link href="/login" className="btn btn-outline">
              Ops login
            </Link>
          </div>
        </header>

        <section className="landing-stats" aria-label="Highlights">
          <div className="landing-stat">
            <strong>4 languages</strong>
            <span>English · हिन्दी · Hinglish · தமிழ்</span>
          </div>
          <div className="landing-stat">
            <strong>300 / 300</strong>
            <span>Offline replay on sample conversations</span>
          </div>
          <div className="landing-stat">
            <strong>Idempotent</strong>
            <span>Retries, rate limits & no double reschedules</span>
          </div>
          <div className="landing-stat">
            <strong>Safety-first</strong>
            <span>Masked PII · no refunds or discounts · STOP opt-out</span>
          </div>
        </section>

        <section className="landing-grid">
          <article className="landing-card">
            <h3>Right flow per failure reason</h3>
            <p>
              Address issues collect a pincode-checked address with a landmark; unreachable customers
              pick a valid re-attempt slot within the 3-day window (no Sundays); COD-not-ready switches to
              prepaid; refusal confirms RTO before anything is written.
            </p>
          </article>
          <article className="landing-card">
            <h3>Writes outcomes, not just chats</h3>
            <p>
              Every confirmed action goes to the hosted TMS with a deterministic idempotency key,
              retries with backoff, reconciles dropped responses, and records a timeline of scheduled
              re-attempts, address updates and RTOs.
            </p>
          </article>
          <article className="landing-card">
            <h3>Built for ops teams</h3>
            <p>
              Live queue with filters, metrics (rescued %, time to resolve, ₹ cost per rescued shipment),
              one-click human takeover, brand-level tone/language/action controls, and a single reminder
              before handoff.
            </p>
          </article>
        </section>
      </div>
    </div>
  );
}
