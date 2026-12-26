"use client";

import { KIT_VERSION } from "@/lib/kit-version";
import { REGISTRY_COMPONENT_COUNT } from "@/lib/registry-components";
import { useCopy } from "@/lib/use-copy";

export function HeroSection() {
  const [copiedInit, copyInit] = useCopy();
  const [copiedCore, copyCore] = useCopy();

  const handleCopyInit = () => {
    void copyInit("npx @thebookingkit/cli init");
  };

  const handleCopyCore = () => {
    void copyCore("npm install @thebookingkit/core");
  };

  return (
    <section className="hero-section" id="hero">
      <div className="hero-inner">
        <div className="hero-left">
          <span className="hero-eyebrow">Open Source &bull; MIT License &bull; v{KIT_VERSION}</span>

          <h1 className="hero-title">
            Ship <span className="accent">Bookings</span>,{" "}
            Not Booking Systems
          </h1>

          <p className="hero-subtitle" style={{ marginBottom: "0.5rem" }}>
            The <strong>NextAuth of Scheduling</strong> — one import gives you
            slot computation, team scheduling, and resource assignment.
            Pure TypeScript. Timezone-safe. Zero vendor lock-in.
          </p>

          <div className="hero-use-cases">
            {[
              "getAvailableSlots()",
              "getTeamSlots()",
              "assignResource()",
              "RRULE",
              "Timezone-Safe",
              "SERIALIZABLE",
            ].map((label) => (
              <span key={label} className="hero-use-case-pill" style={{ fontFamily: "var(--font-mono)", fontSize: "0.78rem" }}>
                {label}
              </span>
            ))}
          </div>

          <div className="hero-npm">
            <span className="hero-npm-label">Quick Start</span>
            <code>npx @thebookingkit/cli init</code>
            <button className="hero-npm-copy" onClick={handleCopyInit} aria-label="Copy init command">
              {copiedInit ? "Copied" : "Copy"}
            </button>
          </div>
          <p style={{ fontSize: "0.72rem", color: "var(--text-muted)", margin: "0.3rem 0 0.5rem" }}>
            Scaffolds config, env template, and component directory. Interactive adapter selection.
          </p>
          <div className="hero-npm" style={{ marginTop: "0.5rem", opacity: 0.8 }}>
            <span className="hero-npm-label">Core Only</span>
            <code>npm install @thebookingkit/core</code>
            <button className="hero-npm-copy" onClick={handleCopyCore} aria-label="Copy install command">
              {copiedCore ? "Copied" : "Copy"}
            </button>
          </div>

          <div className="hero-ctas">
            <a href="#booking" className="btn-hero-primary">
              See Live Demo
            </a>
            <a
              href="https://docs.thebookingkit.dev"
              target="_blank"
              rel="noopener noreferrer"
              className="btn-hero-secondary"
            >
              Read the Docs
            </a>
          </div>

          <div className="hero-links">
            <a
              href="https://github.com/zainalshanan/thebookingkit"
              target="_blank"
              rel="noopener noreferrer"
              className="hero-link"
            >
              GitHub
            </a>
            <a
              href="https://docs.thebookingkit.dev"
              target="_blank"
              rel="noopener noreferrer"
              className="hero-link"
            >
              Documentation
            </a>
            <a
              href="https://docs.thebookingkit.dev/changelog"
              target="_blank"
              rel="noopener noreferrer"
              className="hero-link"
            >
              Changelog
            </a>
          </div>
        </div>

        <div className="hero-right">
          <div className="hero-code-window">
            <div className="code-window-bar">
              <span className="code-dot code-dot-red" />
              <span className="code-dot code-dot-yellow" />
              <span className="code-dot code-dot-green" />
              <span className="code-window-filename">app/api/slots/route.ts</span>
            </div>
            <div className="code-window-body">
              <pre>
                <span className="code-comment">{"// Which slots can a customer book?\n"}</span>
                <span className="code-kw">{"import"}</span>
                {" { "}
                <span className="code-obj">{"getAvailableSlots"}</span>
                {" } "}
                <span className="code-kw">{"from"}</span>
                {" "}
                <span className="code-str">{"\"@thebookingkit/core\""}</span>
                {"\n\n"}
                <span className="code-kw">{"const"}</span>
                {" "}
                <span className="code-obj">{"slots"}</span>
                {" = "}
                <span className="code-fn">{"getAvailableSlots"}</span>
                {"(\n"}
                {"  "}
                <span className="code-comment">{"// RRULE-based availability windows\n"}</span>
                {"  rules,    "}
                <span className="code-comment">{"// AvailabilityRuleInput[]\n"}</span>
                {"  overrides, "}
                <span className="code-comment">{"// date-specific changes\n"}</span>
                {"  bookings,  "}
                <span className="code-comment">{"// existing confirmed bookings\n"}</span>
                {"  range,     "}
                <span className="code-comment">{"// { start: Date, end: Date }\n"}</span>
                {"  "}
                <span className="code-str">{"\"America/New_York\""}</span>
                {",\n"}
                {"  {\n"}
                {"    "}
                <span className="code-prop">{"duration"}</span>
                {": "}
                <span className="code-num">{"30"}</span>
                {",       "}
                <span className="code-comment">{"// minutes\n"}</span>
                {"    "}
                <span className="code-prop">{"bufferBefore"}</span>
                {": "}
                <span className="code-num">{"5"}</span>
                {",\n"}
                {"    "}
                <span className="code-prop">{"bufferAfter"}</span>
                {": "}
                <span className="code-num">{"5"}</span>
                {",\n"}
                {"  }\n"}
                {")\n\n"}
                <span className="code-comment">{"// slots → Slot[] with localStart,\n"}</span>
                <span className="code-comment">{"//   startTime, endTime — ready to render\n"}</span>
                <span className="code-kw">{"return"}</span>
                {" Response."}
                <span className="code-fn">{"json"}</span>
                {"("}
                <span className="code-obj">{"slots"}</span>
                {")\n"}
              </pre>
            </div>
          </div>

          <div className="hero-stats">
            <div className="hero-stat">
              <div className="hero-stat-value" style={{ fontSize: "1.1rem" }}>Postgres 15</div>
              <div className="hero-stat-label">Integration-Tested in CI</div>
            </div>
            <div className="hero-stat">
              <div className="hero-stat-value">5</div>
              <div className="hero-stat-label">Packages</div>
            </div>
            <div className="hero-stat">
              <div className="hero-stat-value">{REGISTRY_COMPONENT_COUNT}</div>
              <div className="hero-stat-label">Registry Components</div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
