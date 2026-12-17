"use client";

import { EventWelcome } from "./EventWelcome";
import { StageWinners } from "./results/StageWinners";
import { eventRootProps, eventThemeContract, eventTokenProperties } from "@/lib/event-theme-contract";
import Image from "next/image";
import { AstraBackdrop } from "@/components/AstraBackdrop";
import { AstraBrand } from "@/components/AstraBrand";
import { ShipmasPoster, ShipmasTicket } from "@/components/Shipmas";
import { DevDayBrand } from "@/components/DevDayBrand";
import { DevDayCharacter } from "@/components/DevDayCharacter";
import { QRCodeSVG } from "qrcode.react";
import { useEffect, useRef, useState } from "react";
import { stageSubmissionPrompt } from "@/lib/event-state";
import type { StagePresentationData, StageTimerData } from "@/lib/stage-presentation";
import { cn } from "@/lib/utils";
import { isOutpostStyle, normalizeVisualStyle } from "@/lib/visual-style";
import { formatSignedClock as formatTimer, submissionsClockLabel, timeLeftMs } from "@/lib/timer-clock";

type TimerUrgency = "normal" | "warning" | "danger";

function timerUrgency(remainingMs: number, durationMs: number): TimerUrgency {
  if (durationMs <= 0) return "normal";
  if (remainingMs <= 0) return "danger";
  const fractionLeft = remainingMs / durationMs;
  if (remainingMs <= 30_000 || fractionLeft <= 0.1) return "danger";
  if (fractionLeft <= 0.25) return "warning";
  return "normal";
}

type ClockTimer = Pick<StageTimerData, "status" | "remainingMs" | "serverNow"> & {
  durationMs: number | null;
  endsAt?: number | null;
};

function useStageTimer(timer: ClockTimer | null | undefined) {
  const [clientNow, setClientNow] = useState(() => Date.now());
  const running = timer?.status === "running";

  useEffect(() => {
    setClientNow(Date.now());
    if (!running) return;

    const interval = window.setInterval(() => {
      setClientNow(Date.now());
    }, 250);

    return () => window.clearInterval(interval);
  }, [running, timer?.serverNow, timer?.remainingMs, timer?.endsAt]);

  if (!timer) {
    return {
      status: "idle" as const,
      label: "Ready",
      remainingMs: 0,
      durationMs: 0,
      display: "0:00",
    };
  }

  // The same reading as every other clock: see lib/timer-clock.ts.
  const remainingMs = timeLeftMs({ ...timer, running: timer.status === "running" }, clientNow);
  const label =
    timer.status === "running"
      ? remainingMs < 0
        ? "Over time"
        : "On clock"
      : timer.status === "paused"
        ? "Paused"
        : "Ready";

  return {
    status: timer.status,
    label,
    remainingMs,
    durationMs: timer.durationMs ?? 0,
    display: formatTimer(remainingMs),
  };
}

/** The judging clock: never below 0:00, and "Time's up" once it runs out, as on the organiser's and judges' pages. */
function useJudgingStageClock(timer: ClockTimer | null | undefined) {
  const clock = useStageTimer(timer);
  if (!timer) return null;
  const over = clock.remainingMs <= 0;
  return {
    ...clock,
    label: over ? "Time's up" : clock.status === "paused" ? "Judging paused" : "Judging closes in",
    display: formatTimer(Math.max(0, clock.remainingMs)),
  };
}

export function StagePresentation({
  stage,
  submissionUrl,
  embedded = false,
}: {
  stage: StagePresentationData;
  submissionUrl: string;
  embedded?: boolean;
}) {
  const visualStyle = normalizeVisualStyle(stage.event.visualStyle);
  const isOutpost = isOutpostStyle(visualStyle);
  const isAstra = visualStyle === "astra";
  const isDevDay = visualStyle === "devday";
  const isShipmas = visualStyle === "shipmas";
  const isHackathon = stage.event.eventType === "hackathon";
  const lineupNoun = isHackathon ? "presenter" : "demoer";
  const projectNoun = isHackathon ? "project" : "demo";
  const currentId = stage.current?.id ?? "empty";
  const lineupIds = stage.lineup.map((item) => item.id).join("-") || "empty";
  const isLive = stage.event.queuePublished;
  const allUpcoming = stage.lineup.slice(1);
  const [visibleUpcomingLimit, setVisibleUpcomingLimit] = useState<number | null>(null);
  const visibleUpcomingCount =
    allUpcoming.length === 0 ? 0 : Math.max(1, visibleUpcomingLimit ?? allUpcoming.length);
  const upcoming = allUpcoming.slice(0, visibleUpcomingCount);
  const hiddenLineupCount = Math.max(stage.remainingCount - 1 - upcoming.length, 0);
  const displayMeetUrl = stage.meetUrl
    ? stage.meetUrl.replace(/^https?:\/\//, "").replace(/\/$/, "")
    : "";
  const stageRootRef = useRef<HTMLElement | null>(null);
  const lineupStackRef = useRef<HTMLDivElement | null>(null);
  const lineupListRef = useRef<HTMLOListElement | null>(null);
  const previousCurrentId = useRef<string | null>(null);
  const [isAdvancing, setIsAdvancing] = useState(false);
  const submissionsClock = useStageTimer(stage.stageTimer);
  // The submissions clock still counts below zero; past it the label says the deadline passed.
  const stageClock = { ...submissionsClock, label: submissionsClockLabel(submissionsClock.remainingMs, submissionsClock.label) };
  const judgingClock = useJudgingStageClock(stage.judgingTimer);
  // During judging the shown clock is the judging clock, so the stage never disagrees with judges.
  const queueTimer = judgingClock ?? stageClock;
  const demoTimer = useStageTimer(stage.demoTimer);
  const showQueueTimer = stage.event.showStageTimerOnStage;
  const showQrStage = stage.event.stageScreenMode === "qr";
  const showSubmissionCount = stage.event.showSubmissionCountOnStage;
  const showDemoTimer =
    !showQrStage && isLive && Boolean(stage.current) && stage.event.showDemoTimerOnStage;
  const queueTimerUrgency = timerUrgency(queueTimer.remainingMs, queueTimer.durationMs);
  const queueTimerFraction =
    queueTimer.durationMs > 0
      ? Math.min(Math.max(queueTimer.remainingMs / queueTimer.durationMs, 0), 1)
      : 0;
  const demoTimerStateClass = showDemoTimer
    ? ` is-${demoTimer.status}${demoTimer.remainingMs < 0 ? " is-overtime" : ""}`
    : "";
  const waitingCount = stage.waitingCount;
  const liveLineupIsComplete = isLive && !stage.current && stage.remainingCount === 0;
  const currentStageLabel = stage.current
    ? isHackathon
      ? "Now pitching"
      : "Now demoing"
    : liveLineupIsComplete
      ? `All ${isHackathon ? "pitches" : "demos"} complete`
      : isLive
        ? isHackathon ? "Waiting for the first pitch" : "Waiting for presenter"
        : isHackathon
          ? "Now pitching"
          : "Now demoing";
  const currentStageTitle =
    (isOutpost ? stage.current?.demoTitle : stage.current?.teamName ?? stage.current?.name) ??
    (isLive
      ? liveLineupIsComplete
        ? `End of the ${isHackathon ? "presentation" : "demo"} lineup`
        : `No ${lineupNoun} selected`
      : `Submit your ${projectNoun} here`);
  const currentStageSubtitle =
    (isOutpost ? stage.current?.description : stage.current?.demoTitle) ??
    (isLive
      ? liveLineupIsComplete
        ? "Thanks for watching."
        : `Waiting for the next ${projectNoun}.`
      : stage.event.name);

  useEffect(() => {
    if (!isLive || allUpcoming.length === 0) {
      setVisibleUpcomingLimit(0);
      return;
    }

    let frame: number | null = null;

    function measureUpcomingLimit() {
      if (frame !== null) window.cancelAnimationFrame(frame);

      frame = window.requestAnimationFrame(() => {
        frame = null;
        const root = stageRootRef.current;
        const stack = lineupStackRef.current;
        const list = lineupListRef.current;
        const rows = list ? (Array.from(list.children) as HTMLElement[]) : [];

        if (!root || !stack || !list || rows.length === 0) {
          setVisibleUpcomingLimit(allUpcoming.length);
          return;
        }

        const rootStyle = window.getComputedStyle(root);
        const listStyle = window.getComputedStyle(list);
        const bottomPadding = Number.parseFloat(rootStyle.paddingBottom) || 0;
        const rowGap = Number.parseFloat(listStyle.rowGap) || Number.parseFloat(listStyle.gap) || 0;
        const rowHeights = rows
          .map((row) => row.getBoundingClientRect().height)
          .filter((height) => height > 0);
        const fallbackRowHeight = Math.max(...rowHeights);

        if (!Number.isFinite(fallbackRowHeight) || fallbackRowHeight <= 0) {
          setVisibleUpcomingLimit(allUpcoming.length);
          return;
        }

        const rootRect = root.getBoundingClientRect();
        const stackRect = stack.getBoundingClientRect();
        const listRect = list.getBoundingClientRect();
        const embeddedScale =
          embedded && root.offsetHeight > 0 ? rootRect.height / root.offsetHeight : 1;
        const listTop = embedded
          ? (listRect.top - rootRect.top) / embeddedScale
          : listRect.top;
        const reservedBelowList = embedded
          ? Math.max((stackRect.bottom - listRect.bottom) / embeddedScale, 0)
          : Math.max(stackRect.bottom - listRect.bottom, 0);
        const boundaryBottom = embedded ? root.offsetHeight : window.innerHeight;
        const availableListHeight = Math.max(
          boundaryBottom - bottomPadding - listTop - reservedBelowList,
          0,
        );

        let nextLimit = 0;
        let usedHeight = 0;

        for (let index = 0; index < allUpcoming.length; index += 1) {
          const rowHeight = rowHeights[index] ?? fallbackRowHeight;
          const nextHeight = usedHeight + rowHeight + (nextLimit > 0 ? rowGap : 0);
          if (nextHeight > availableListHeight) break;
          usedHeight = nextHeight;
          nextLimit += 1;
        }

        const cappedLimit = Math.max(1, Math.min(allUpcoming.length, nextLimit));
        setVisibleUpcomingLimit((currentLimit) =>
          currentLimit === cappedLimit ? currentLimit : cappedLimit,
        );
      });
    }

    measureUpcomingLimit();
    const resizeObserver = new ResizeObserver(measureUpcomingLimit);
    if (stageRootRef.current) resizeObserver.observe(stageRootRef.current);
    if (lineupStackRef.current) resizeObserver.observe(lineupStackRef.current);
    if (lineupListRef.current) resizeObserver.observe(lineupListRef.current);
    window.addEventListener("resize", measureUpcomingLimit);

    return () => {
      if (frame !== null) window.cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      window.removeEventListener("resize", measureUpcomingLimit);
    };
  }, [allUpcoming.length, embedded, hiddenLineupCount, isLive, lineupIds, stage.meetUrl]);

  useEffect(() => {
    if (!isLive) {
      previousCurrentId.current = null;
      setIsAdvancing(false);
      return;
    }
    if (previousCurrentId.current === null) {
      previousCurrentId.current = currentId;
      return;
    }
    if (previousCurrentId.current === currentId) return;

    previousCurrentId.current = currentId;
    setIsAdvancing(true);
    const timeout = window.setTimeout(() => setIsAdvancing(false), 760);
    return () => window.clearTimeout(timeout);
  }, [currentId, isLive]);

  const Root = embedded ? "div" : "main";
  // Once the event finishes with its winners submitted, the stage shows them instead of the lineup.
  const results = stage.results;

  if (visualStyle === "neutral" && showQrStage && !results) return <Root className="neutral-stage" data-event-stage="classic" style={eventTokenProperties(eventThemeContract("neutral", stage.event.theme))} inert={embedded ? true : undefined}>
    <EventWelcome name={stage.event.name} eventType={stage.event.eventType} submissionUrl={submissionUrl} theme={stage.event.theme} closed={stage.event.submissionsClosed} />
    {showQueueTimer && <div className={`neutral-stage-timer is-${queueTimerUrgency}`} aria-live="polite">{queueTimer.label} <strong>{queueTimer.display}</strong></div>}
    {showSubmissionCount && <p className="neutral-stage-count">{waitingCount} {isHackathon ? "projects" : "demos"} submitted</p>}
  </Root>;

  return (
    <Root
      aria-hidden={embedded ? true : undefined}
      {...eventRootProps(visualStyle, stage.event.theme, "stage")}
      className={cn(
        "stage",
        visualStyle === "neutral" && "stage-neutral",
        isOutpost && "stage-outpost",
        isAstra && "stage-astra",
        isShipmas && "stage-shipmas",
        isDevDay && "stage-devday",
        isDevDay && showDemoTimer && "has-demo-timer",
        isDevDay && currentStageTitle.length > 30 && "has-long-title",
        isShipmas && (showQrStage ? stage.event.name.length > 35 : currentStageTitle.length > 20) && "has-long-title",
        isAdvancing && "stage-advancing",
      )}
      inert={embedded ? true : undefined}
      data-visual-style={visualStyle}
      data-embedded={embedded || undefined}
      ref={(node: HTMLElement | null) => {
        stageRootRef.current = node;
      }}
    >
      {isDevDay ? (
        <header className="devday-stage-header">
          <DevDayBrand className="devday-stage-brand" />
          <span className="devday-stage-event">{stage.event.name}</span>
        </header>
      ) : isAstra ? (
        <>
          <AstraBackdrop animated={!embedded} />
          <AstraBrand className="astra-stage-brand" />
        </>
      ) : isShipmas || visualStyle === "neutral" ? null : isOutpost ? (
        <Image
          className="outpost-stage-mark"
          src="/outpost/logo-white.png"
          alt="Outpost"
          width={260}
          height={85}
          priority
        />
      ) : (
        <span className="codex-mark stage-mark" aria-hidden />
      )}
      {isShipmas && showQrStage && !results ? <ShipmasPoster /> : null}
      {results ? <StageWinners eventName={stage.event.name} results={results} layout={isAstra ? "lineup" : "podium"} /> : <section className="stage-grid">
        {showQrStage ? (
          <div className="stage-main stage-qr-main">
            {showQueueTimer ? (
              <div
                className={`stage-queue-timer is-${queueTimer.status} is-${queueTimerUrgency}`}
                aria-live="polite"
              >
                <span>{queueTimer.label}</span>
                <strong>{queueTimer.display}</strong>
                <div className="stage-queue-timer-track" aria-hidden>
                  <div
                    className="stage-queue-timer-fill"
                    style={{ width: `${queueTimerFraction * 100}%` }}
                  />
                </div>
              </div>
            ) : null}
            <div className="stage-title">{stage.event.name}</div>
            {isDevDay ? (
              <div className="devday-stage-character-slot">
                <DevDayCharacter variant="blue" className="devday-stage-character" interactive={!embedded} />
              </div>
            ) : null}
          </div>
        ) : (
          <div className="stage-main">
            {isShipmas ? <ShipmasTicket name={stage.event.name} /> : null}
            <div className="stage-current-content" key={currentId}>
              <p className="stage-label">{currentStageLabel}</p>
              <div className="stage-title">{currentStageTitle}</div>
              <div className="stage-subtitle">{currentStageSubtitle}</div>
              {stage.current && stage.current.tracks.length > 0 ? (
                <ul className="stage-tracks" aria-label="Tracks">
                  {stage.current.tracks.map((track) => (
                    <li key={track}>{track}</li>
                  ))}
                </ul>
              ) : null}
              {showDemoTimer ? (
                <div className={`stage-demo-timer${demoTimerStateClass}`} aria-live="polite">
                  <span>{demoTimer.label}</span>
                  <strong>{demoTimer.display}</strong>
                </div>
              ) : null}
            </div>
            {isDevDay ? (
              <div className="devday-stage-character-slot">
                <DevDayCharacter variant="purple" className="devday-stage-character" interactive={!embedded} />
                <span className="devday-stage-dot-caption">{liveLineupIsComplete ? "See you at the next one." : "Built to be shared."}</span>
              </div>
            ) : null}
          </div>
        )}

        <aside className="stage-side">
          {!showQrStage ? (
            <div className="stage-lineup-stack" key={lineupIds} ref={lineupStackRef}>
              <div className="stage-lineup-header">
                <p className="stage-label">Coming up</p>
                <span>
                  {stage.remainingCount} {lineupNoun}{stage.remainingCount === 1 ? "" : "s"}
                </span>
              </div>
              {upcoming.length > 0 ? (
                <ol className="stage-lineup-list" ref={lineupListRef}>
                  {upcoming.map((item, index) => (
                    <li className={index === 0 ? "is-next" : "is-later"} key={item.id}>
                      <span className="stage-lineup-position">
                        {index === 0 ? "Up next" : `#${index + 2}`}
                      </span>
                      <span className="stage-lineup-copy">
                        <span className="stage-lineup-person">
                          {isOutpost ? item.demoTitle : item.teamName ?? item.name}
                        </span>
                        <span className="stage-lineup-demo">
                          {isOutpost ? item.description : item.demoTitle}
                        </span>
                      </span>
                    </li>
                  ))}
                </ol>
              ) : (
                <div className="stage-lineup-empty">
                  <h2>
                    {stage.current
                      ? `End of the ${isHackathon ? "presentation" : "demo"} lineup`
                      : `No more ${isHackathon ? "presenters" : "demos"} queued`}
                  </h2>
                  <p>
                    {stage.current
                      ? `This is the last ${projectNoun}.`
                      : `The ${isHackathon ? "presentation" : "demo"} lineup is complete.`}
                  </p>
                </div>
              )}
              {hiddenLineupCount > 0 ? (
                <p className="stage-lineup-more">
                  +{hiddenLineupCount} more published {lineupNoun}
                  {hiddenLineupCount === 1 ? "" : "s"}
                </p>
              ) : null}
              {stage.meetUrl ? (
                <div className="stage-access">
                  <span className="stage-access-label">Stage access</span>
                  <a className="stage-meet-url" href={stage.meetUrl} target="_blank" rel="noreferrer">
                    {displayMeetUrl}
                  </a>
                </div>
              ) : null}
            </div>
          ) : (
            <div className="stage-qr-shell">
              {isShipmas && stage.event.submissionsClosed ? (
                <p className="stage-title">Submissions are closed</p>
              ) : (
                <div className="stage-qr-stack">
                  {isDevDay ? (
                    <DevDayCharacter variant="orange" className="devday-stage-qr-character" interactive={!embedded} />
                  ) : isShipmas ? null : <Image
                    src="/mascot.png"
                    alt=""
                    aria-hidden
                    width={130}
                    height={110}
                    priority
                    className="stage-mascot"
                  />}
                  <div className="qr-box">
                    <QRCodeSVG value={submissionUrl} size={264} marginSize={isShipmas ? 4 : 2} />
                    <h3 style={{ marginTop: 14 }}>{stageSubmissionPrompt(stage.event.eventType)}</h3>
                  </div>
                </div>
              )}
              {showSubmissionCount ? (
                <p className="stage-qr-count" aria-live="polite">
                  {waitingCount} in queue
                </p>
              ) : null}
            </div>
          )}
        </aside>
      </section>}
    </Root>
  );
}
