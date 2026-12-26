import Link from "next/link";
import { CopyCommand } from "./copy-button";
import styles from "./landing.module.css";

const facts = [
  {
    index: "01",
    title: "Chat from anywhere",
    desc: "One thread per task, open in any browser.",
  },
  {
    index: "02",
    title: "Runs on your laptop",
    desc: "fc works inside your repo, on your machine.",
  },
  {
    index: "03",
    title: "Session-aware threads",
    desc: "Each chat keeps its OpenCode context.",
  },
  {
    index: "04",
    title: "Keys and live events",
    desc: "Revocable API keys with realtime replies.",
  },
];

export default function Home() {
  return (
    <div className={styles.page}>
      <a className={styles.skipLink} href="#main">
        Skip to content
      </a>

      <header className={styles.header}>
        <div className={styles.headerInner}>
          <Link href="/" className={styles.brand} aria-label="Farchat home">
            <span className={styles.brandPrompt} aria-hidden="true">
              ❯
            </span>
            <span>farchat</span>
          </Link>
          <nav className={styles.nav} aria-label="Page sections">
            <a href="#how">how it works</a>
            <a href="#features">features</a>
            <a href="#cli">fc cli</a>
          </nav>
          <div className={styles.headerActions}>
            <Link href="/login" className={styles.loginLink}>
              log in
            </Link>
            <Link href="/register" className={styles.navCta}>
              start chatting
            </Link>
          </div>
        </div>
      </header>

      <main id="main">
        <section className={styles.hero} aria-labelledby="hero-title">
          <div className={styles.container}>
            <div className={styles.heroGrid}>
              <div className={styles.heroCopy}>
                <div className={styles.eyebrow}>
                  <span className={styles.liveDot} aria-hidden="true" />
                  local agent chat
                  <span className={styles.eyebrowDivider} aria-hidden="true">
                    /
                  </span>
                  opencode runner
                </div>

                <h1 id="hero-title" className={styles.title}>
                  <span className={styles.titleLine}>Your local agent,</span>{" "}
                  <span className={styles.titleLine}>now in your</span>{" "}
                  <span className={`${styles.titleLine} ${styles.titleAccent}`}>
                    group chat.
                  </span>
                </h1>

                <p className={styles.lead}>
                  Farchat connects a browser chat to OpenCode running on your
                  laptop. Send a prompt from anywhere. <code>fc</code> picks it
                  up, works inside your repo, and posts the answer back in real
                  time.
                </p>

                <div className={styles.heroActions}>
                  <Link href="/register" className={styles.btnPrimary}>
                    Create account <span aria-hidden="true">→</span>
                  </Link>
                  <a href="#how" className={styles.btnSecondary}>
                    See how it works
                  </a>
                </div>

                <ul className={styles.heroPoints} aria-label="Highlights">
                  <li>Runs on your machine</li>
                  <li>No cloud agent</li>
                  <li>Live thread updates</li>
                </ul>
              </div>

              <div className={styles.heroVisual}>
                <div className={styles.terminalGlow} aria-hidden="true" />
                <div className={styles.window}>
                  <div className={styles.windowBar}>
                    <div className={styles.windowDots} aria-hidden="true">
                      <span />
                      <span />
                      <span />
                    </div>
                    <div className={styles.windowTitle}>
                      <span className={styles.windowHash} aria-hidden="true">
                        #
                      </span>{" "}
                      api-refactor
                    </div>
                    <div className={styles.windowStatus}>
                      <span className={styles.statusDot} aria-hidden="true" />
                      agent online
                    </div>
                  </div>

                  <div className={styles.windowBody}>
                    <div className={styles.userMsg}>
                      <div className={styles.msgHead}>
                        <span className={styles.userPrompt} aria-hidden="true">
                          ❯
                        </span>
                        <span className={styles.userName}>you</span>
                        <span className={styles.msgTime}>09:41</span>
                      </div>
                      <p>The auth tests are flaky. Find out why and fix it.</p>
                    </div>

                    <div className={styles.agentMsg}>
                      <div className={styles.msgHead}>
                        <span className={styles.agentName}>● agent</span>
                        <span className={styles.doneChip}>done in 14s</span>
                        <span className={styles.msgTime}>09:42</span>
                      </div>
                      <div className={styles.agentBody}>
                        <p>Found a race in refresh-token rotation.</p>
                        <p className={styles.dim}>
                          Two tabs refresh at once. The second cookie gets
                          rejected.
                        </p>
                        <ul className={styles.diffList}>
                          <li>
                            <span className={styles.diffAdd}>+</span>
                            <span>lib/auth.ts</span>
                            <span className={styles.dim}>· grace window</span>
                          </li>
                          <li>
                            <span className={styles.diffAdd}>+</span>
                            <span>test/auth.test.ts</span>
                            <span className={styles.dim}>
                              · concurrent refresh
                            </span>
                          </li>
                          <li>
                            <span className={styles.diffCheck}>✓</span>
                            <span>51 tests passing</span>
                          </li>
                        </ul>
                      </div>
                    </div>

                    <div className={styles.replyBar} aria-hidden="true">
                      <span className={styles.replyPrompt}>❯</span>
                      <span className={styles.replyDraft}>
                        now add a regression test
                      </span>
                      <span className={styles.caret} />
                      <span className={styles.replyKey}>↵</span>
                    </div>
                  </div>
                </div>

                <div className={styles.runnerCard}>
                  <div className={styles.runnerCardHead}>
                    <span className={styles.runnerDot} aria-hidden="true" />
                    <span className={styles.runnerName}>fc run</span>
                    <span className={styles.runnerWhere}>on your laptop</span>
                  </div>
                  <code className={styles.runnerCmd}>
                    opencode serve · claimed 1 message
                  </code>
                </div>
              </div>
            </div>

            <ul className={styles.factRow} aria-label="Product highlights">
              {facts.map((fact) => (
                <li key={fact.index} className={styles.fact}>
                  <span className={styles.factIndex}>{fact.index}</span>
                  <span className={styles.factTitle}>{fact.title}</span>
                  <span className={styles.factDesc}>{fact.desc}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section id="how" className={styles.section} aria-labelledby="how-title">
          <div className={styles.container}>
            <div className={styles.sectionHead}>
              <p className={styles.kicker}>how it works</p>
              <h2 id="how-title" className={styles.sectionTitle}>
                The runtime stays on your laptop.
                <br className={styles.titleBreak} /> The conversation follows
                you.
              </h2>
              <p className={styles.sectionLead}>
                Farchat is the relay, not the runtime. Messages wait in the
                thread until your runner claims them, then the answer lands
                back in the browser.
              </p>
            </div>

            <ol className={styles.steps}>
              <li className={styles.step}>
                <span className={styles.stepNumber}>01 / create</span>
                <h3>Open a thread</h3>
                <p>
                  Create an account and a chat for the task. Every thread keeps
                  its own history and OpenCode session.
                </p>
                <div className={styles.stepArt} aria-hidden="true">
                  <div className={styles.miniPanel}>
                    <div
                      className={`${styles.miniRow} ${styles.miniRowActive}`}
                    >
                      <span>
                        <span className={styles.miniHash}>#</span> api-refactor
                      </span>
                      <span className={styles.miniTag}>agent</span>
                    </div>
                    <div className={styles.miniRow}>
                      <span>
                        <span className={styles.miniHash}>#</span>{" "}
                        release-notes
                      </span>
                      <span className={styles.miniTag}>agent</span>
                    </div>
                    <div className={styles.miniRow}>
                      <span>
                        <span className={styles.miniHash}>#</span> bug-triage
                      </span>
                      <span className={styles.miniTag}>agent</span>
                    </div>
                  </div>
                </div>
              </li>

              <li className={styles.step}>
                <span className={styles.stepNumber}>02 / connect</span>
                <h3>Start the runner</h3>
                <p>
                  Run fc on the laptop with your repo. It logs in through the
                  browser, stores a revocable key, and starts OpenCode locally.
                </p>
                <div className={styles.stepArt} aria-hidden="true">
                  <div className={styles.miniPanel}>
                    <div className={styles.miniCmd}>
                      <span className={styles.miniPrompt}>$</span> fc login
                    </div>
                    <div className={styles.miniCmd}>
                      <span className={styles.miniPrompt}>$</span> fc run
                    </div>
                    <div className={styles.miniStatus}>
                      <span className={styles.miniStatusDot} /> polling every
                      3s
                    </div>
                  </div>
                </div>
              </li>

              <li className={styles.step}>
                <span className={styles.stepNumber}>03 / send</span>
                <h3>Chat normally</h3>
                <p>
                  Send a prompt from any browser. fc claims it, runs the agent
                  in your repo, and posts the answer back live.
                </p>
                <div className={styles.stepArt} aria-hidden="true">
                  <div className={styles.miniPanel}>
                    <div className={styles.miniCmd}>
                      <span className={styles.miniPrompt}>❯</span> now add a
                      regression test
                    </div>
                    <div className={styles.miniStatus}>
                      <span className={styles.miniQueue}>[processing]</span>{" "}
                      claimed by fc
                    </div>
                    <div className={styles.miniSuccess}>
                      <span>✓</span> reply posted{" "}
                      <span className={styles.miniDim}>· 09:42</span>
                    </div>
                  </div>
                </div>
              </li>
            </ol>
          </div>
        </section>

        <section
          id="features"
          className={styles.sectionAlt}
          aria-labelledby="features-title"
        >
          <div className={styles.container}>
            <div className={styles.sectionHead}>
              <p className={styles.kicker}>built for focused work</p>
              <h2 id="features-title" className={styles.sectionTitle}>
                A thin relay between your browser and your machine.
              </h2>
              <p className={styles.sectionLead}>
                No cloud agent and no remote shell. Farchat carries the
                conversation; your laptop does the work.
              </p>
            </div>

            <div className={styles.bento}>
              <article className={`${styles.card} ${styles.cardLocal}`}>
                <p className={styles.cardLabel}>local runtime</p>
                <h3>Your code never leaves your machine.</h3>
                <p>
                  The agent runs through <code>opencode serve</code> on the
                  laptop you choose, inside the repo you point it at. Farchat
                  only stores the thread and hands messages to your runner.
                </p>
                <div className={styles.flow} aria-hidden="true">
                  <div className={styles.flowNode}>
                    <span className={styles.flowLabel}>browser</span>
                    <span className={styles.flowSub}>your chat</span>
                  </div>
                  <span className={styles.flowArrow}>→</span>
                  <div className={styles.flowNode}>
                    <span className={styles.flowLabel}>farchat</span>
                    <span className={styles.flowSub}>relay</span>
                  </div>
                  <span className={styles.flowArrow}>→</span>
                  <div
                    className={`${styles.flowNode} ${styles.flowNodeActive}`}
                  >
                    <span className={styles.flowLabel}>fc run</span>
                    <span className={styles.flowSub}>your laptop</span>
                  </div>
                  <span className={styles.flowArrow}>→</span>
                  <div
                    className={`${styles.flowNode} ${styles.flowNodeActive}`}
                  >
                    <span className={styles.flowLabel}>opencode</span>
                    <span className={styles.flowSub}>your repo</span>
                  </div>
                </div>
              </article>

              <article className={`${styles.card} ${styles.cardSession}`}>
                <p className={styles.cardLabel}>sessions</p>
                <h3>A session that sticks to each chat.</h3>
                <p>
                  A thread binds to an OpenCode session and reuses it for
                  follow-up prompts. Rebind to another session whenever you
                  want without leaving the chat.
                </p>
                <div className={styles.sessionVisual} aria-hidden="true">
                  <span className={styles.sessionChip}>
                    <span className={styles.sessionHash}>#</span> api-refactor
                  </span>
                  <span className={styles.sessionLink}>⇄</span>
                  <span className={styles.sessionChip}>
                    <span className={styles.sessionDot} /> ses_8f2a…
                  </span>
                </div>
              </article>

              <article className={`${styles.card} ${styles.cardSmall}`}>
                <p className={styles.cardLabel}>presence</p>
                <h3>Know when the agent is online.</h3>
                <p>
                  fc polls for work with your API key. While it runs, the chat
                  shows an agent online badge and replies arrive over live
                  events.
                </p>
                <div className={styles.presenceVisual} aria-hidden="true">
                  <span className={styles.presenceBadge}>
                    <span className={styles.statusDot} /> agent online
                  </span>
                  <span className={styles.presenceMeta}>[live]</span>
                </div>
              </article>

              <article className={`${styles.card} ${styles.cardSmall}`}>
                <p className={styles.cardLabel}>access</p>
                <h3>Keys, hashed and revocable.</h3>
                <p>
                  Mint <code>wbk_…</code> keys in the web UI. Only a hash is
                  stored at rest, and one click revokes a key that has been
                  shared too widely.
                </p>
                <div className={styles.keyVisual} aria-hidden="true">
                  <code>wbk_4f9a••••••••••••</code>
                  <span className={styles.keyAction}>revoke</span>
                </div>
              </article>

              <article className={`${styles.card} ${styles.cardSmall}`}>
                <p className={styles.cardLabel}>commands</p>
                <h3>Drive the session from chat.</h3>
                <p>
                  Slash commands control the runner without opening a
                  terminal: check status, list or bind sessions, and switch
                  models.
                </p>
                <div className={styles.commandChips} aria-hidden="true">
                  <code>/status</code>
                  <code>/sessions</code>
                  <code>/bind 2</code>
                  <code>/models</code>
                  <code>/model 1</code>
                  <code>/unbind</code>
                </div>
              </article>
            </div>
          </div>
        </section>

        <section id="cli" className={styles.cliSection} aria-labelledby="cli-title">
          <div className={`${styles.container} ${styles.cliGrid}`}>
            <div className={styles.cliCopy}>
              <p className={styles.kicker}>fc cli</p>
              <h2 id="cli-title" className={styles.sectionTitle}>
                One command on your laptop. Every chat within reach.
              </h2>
              <p className={styles.sectionLead}>
                fc is the small Go CLI that connects your machine to Farchat.
                Log in once, leave it running, and answer threads from any
                browser.
              </p>
              <ul className={styles.cliList}>
                <li>
                  <span className={styles.cliMark} aria-hidden="true">
                    ▸
                  </span>
                  <span>
                    <strong>Browser login.</strong> Authorizes through a
                    one-time callback and saves a revocable API key.
                  </span>
                </li>
                <li>
                  <span className={styles.cliMark} aria-hidden="true">
                    ▸
                  </span>
                  <span>
                    <strong>Claims queued prompts.</strong> Messages wait in the
                    thread until your runner is ready to take them.
                  </span>
                </li>
                <li>
                  <span className={styles.cliMark} aria-hidden="true">
                    ▸
                  </span>
                  <span>
                    <strong>Starts OpenCode locally.</strong> Runs{" "}
                    <code>opencode serve</code> on a free local port and keeps
                    session bindings in sync.
                  </span>
                </li>
                <li>
                  <span className={styles.cliMark} aria-hidden="true">
                    ▸
                  </span>
                  <span>
                    <strong>Stays out of your way.</strong> Config lives in{" "}
                    <code>~/.config/fc/config.json</code> with mode 0600.
                  </span>
                </li>
              </ul>
            </div>

            <div className={styles.cliWindowWrap}>
              <div className={styles.terminalGlow} aria-hidden="true" />
              <div className={`${styles.window} ${styles.cliWindow}`}>
                <div className={styles.windowBar}>
                  <div className={styles.windowDots} aria-hidden="true">
                    <span />
                    <span />
                    <span />
                  </div>
                  <div className={styles.windowTitle}>
                    ~/farchat <span className={styles.windowDash}>—</span> fc
                  </div>
                  <CopyCommand
                    text="fc login && fc run"
                    className={styles.copyBtn}
                  />
                </div>
                <pre
                  className={styles.cliBody}
                  aria-label="Example fc terminal session"
                >
                  <span className={styles.termPrompt}>$</span>{" "}
                  <span className={styles.termCmd}>fc login</span>
                  {"\n"}
                  <span className={styles.termDim}>
                    {"  "}Logged in as you@example.com
                  </span>
                  {"\n"}
                  <span className={styles.termDim}>
                    {"  "}API key wbk_4f9a… saved to config
                  </span>
                  {"\n\n"}
                  <span className={styles.termPrompt}>$</span>{" "}
                  <span className={styles.termCmd}>fc run</span>
                  {"\n"}
                  <span className={styles.termDim}>
                    {"  "}fc run: polling https://farchat.app every 3000ms
                  </span>
                  {"\n"}
                  <span className={styles.termDim}>
                    {"  "}Starting opencode serve…
                  </span>
                  {"\n"}
                  <span className={styles.termSuccess}>{"  "}opencode ready</span>
                  {"\n"}
                  <span className={styles.termDim}>
                    {"  "}[api-refactor] agent: fix the flaky auth test
                  </span>
                  {"\n"}
                  <span className={styles.termSuccess}>
                    {"  "}[api-refactor] replied:
                  </span>{" "}
                  <span className={styles.termText}>
                    Found a race in refresh-token rotation…
                  </span>
                </pre>
              </div>
              <p className={styles.cliFootnote}>
                <span className={styles.footDot} aria-hidden="true" />
                <span>
                  Needs OpenCode installed locally. Set{" "}
                  <code>OPENCODE_BIN</code> or <code>OPENCODE_DIR</code> if it
                  lives somewhere else.
                </span>
              </p>
            </div>
          </div>
        </section>

        <section className={styles.ctaSection} aria-labelledby="cta-title">
          <div className={styles.container}>
            <div className={styles.ctaPanel}>
              <div className={styles.ctaGlow} aria-hidden="true" />
              <p className={styles.ctaPrompt}>
                <span aria-hidden="true">❯</span> ready when you are
              </p>
              <h2 id="cta-title" className={styles.ctaTitle}>
                Put your laptop agent in a browser tab.
              </h2>
              <p className={styles.ctaLead}>
                Create an account, start <code>fc run</code> on your machine,
                then send the first prompt from anywhere.
              </p>
              <div className={styles.ctaActions}>
                <Link href="/register" className={styles.btnPrimary}>
                  Create account <span aria-hidden="true">→</span>
                </Link>
                <Link href="/login" className={styles.btnSecondary}>
                  Log in
                </Link>
              </div>
              <p className={styles.ctaNote}>
                Your app. Your machine. Your OpenCode install.
              </p>
            </div>
          </div>
        </section>
      </main>

      <footer className={styles.footer}>
        <div className={`${styles.container} ${styles.footerInner}`}>
          <Link href="/" className={styles.brand} aria-label="Farchat home">
            <span className={styles.brandPrompt} aria-hidden="true">
              ❯
            </span>
            <span>farchat</span>
          </Link>
          <span className={styles.footerTag}>
            chat with your agent from far.
          </span>
          <nav className={styles.footerLinks} aria-label="Footer">
            <Link href="/login">log in</Link>
            <Link href="/register">register</Link>
            <Link href="/chat">chats</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
