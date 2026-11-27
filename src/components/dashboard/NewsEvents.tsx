"use client";

import { useState } from "react";
import type { EventView, NewsView } from "@/lib/services/dashboard-data";
import { fmtDate } from "@/lib/format";

const EVENT_TYPE: Record<string, string> = { earnings: "Earnings", dividend: "Dividend", agm: "General meeting", investor_day: "Investor day", product: "Product", regulatory: "Regulatory", macro: "Macro", other: "Event" };

export function NewsItems({ news }: { news: NewsView[] }) {
  return (
    <>
      {news.map((n) => (
        <article className="item" key={n.id}>
          <small>
            {n.tickers.length ? n.tickers.join(", ") : (n.topic ?? "Macro / industry")} · {n.publisher} · {fmtDate(n.publishedAt)}
            {n.classification !== "fact" && <> · <span className={n.classification === "rumor" ? "badge warn" : "badge neutral"}>{n.classification.toUpperCase()}</span></>}
          </small>
          <h3 style={{ marginTop: 3 }}>
            <a className="news-title" href={n.url} target="_blank" rel="noopener noreferrer">{n.title} <span aria-hidden="true">↗</span><span className="sr-only">(opens source in new tab)</span></a>
          </h3>
          <p>{n.summary}</p>
          <p style={{ fontSize: 12, marginTop: 2 }}><b>Relevance:</b> {n.relevance}</p>
        </article>
      ))}
    </>
  );
}

export function NewsCard({ news }: { news: NewsView[] }) {
  return (
    <div className="card" data-testid="news">
      <div className="heading">
        <h2>Related News</h2>
        <span className="badge neutral">Research</span>
      </div>
      {news.length ? <NewsItems news={news} /> : <p className="muted">No news imported for the active companies yet.</p>}
    </div>
  );
}

export function EventItems({ events }: { events: EventView[] }) {
  return (
    <>
      {events.map((e) => (
        <article className="item" key={e.id} style={e.isPast ? { opacity: 0.7 } : undefined}>
          <small>
            {e.ticker ?? "Macro"} · {EVENT_TYPE[e.type] ?? e.type} · <span className={e.status === "confirmed" ? "badge" : "badge wait"}>{e.status === "confirmed" ? "CONFIRMED" : "ESTIMATED"}</span>
            {e.isPast && " · past"}
          </small>
          <h3 style={{ marginTop: 3 }}>{e.title}</h3>
          <p>
            {fmtDate(e.date)}{e.time ? ` · ${e.time}` : ""}{e.timezone ? ` ${e.timezone}` : e.time ? "" : " · time not announced"}
            {" · "}<a href={e.sourceUrl} target="_blank" rel="noopener noreferrer">Source<span className="sr-only"> for {e.title} (opens in new tab)</span></a>
          </p>
          {e.relevance && <p style={{ fontSize: 12, marginTop: 2 }}><b>Expected relevance:</b> {e.relevance}</p>}
        </article>
      ))}
    </>
  );
}

export function EventsCard({ events }: { events: EventView[] }) {
  const [showPast, setShowPast] = useState(false);
  const upcoming = events.filter((e) => !e.isPast);
  const past = events.filter((e) => e.isPast).reverse();
  const list = showPast ? [...upcoming, ...past] : upcoming;
  return (
    <div className="card" data-testid="events">
      <div className="heading">
        <h2>Upcoming events</h2>
        {past.length > 0 && (
          <button type="button" style={{ padding: "5px 10px", fontSize: 12 }} aria-pressed={showPast} onClick={() => setShowPast((s) => !s)}>
            {showPast ? "Hide past" : `Show past (${past.length})`}
          </button>
        )}
      </div>
      {list.length ? <EventItems events={list} /> : <p className="muted">No upcoming events imported for the active companies.</p>}
    </div>
  );
}
