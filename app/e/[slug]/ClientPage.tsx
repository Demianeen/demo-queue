"use client";

import { eventRootProps } from "@/lib/event-theme-contract";
import { FocusEvent, FormEvent, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery } from "convex/react";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import type { Id } from "@/convex/_generated/dataModel";
import { TrackPicker } from "@/components/TrackPicker";
import { EMAIL_TAKEN_MESSAGE, SubmissionEmailField } from "@/components/SubmissionEmailField";
import { browserClientId } from "@/lib/client-id";
import { convexErrorText } from "@/lib/convex-error";
import { captureEvent, registerFormId } from "@/lib/posthog-browser";
import { SubmittedView } from "./SubmittedView";
import { forgetSubmission, readRememberedSubmission, rememberSubmission } from "@/lib/remembered-submission";
import { LockKeyholeIcon, Plus, Trash2 } from "lucide-react";
import { useParams, useRouter } from "next/navigation";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MAX_SUBMISSION_URL_LENGTH, parseSubmissionLinks } from "@/lib/link-submissions";
import { api } from "../../../convex/_generated/api";
import { participantPath } from "@/lib/routes";
import { randomQueueOrder, randomToken } from "@/lib/tokens";
import {
  SUBMISSION_FIELD_LIMITS,
  FieldLimitIssue,
  emailKey,
  firstFieldLimitIssue,
  firstInvalidFieldName,
  isValidPhone,
  socialLinksError,
} from "@/lib/validation";
import { Brand } from "@/app/Brand";
import { Skeleton } from "@/app/Skeleton";
import { AstraHero } from "@/components/AstraHero";
import { ShipmasPoster, ShipmasTicket } from "@/components/Shipmas";
import { DevDayHero } from "@/components/DevDayHero";
import { OutpostHero } from "@/components/OutpostHero";
import { cn } from "@/lib/utils";
import { isOutpostStyle, normalizeVisualStyle, usesShipmasLinks } from "@/lib/visual-style";
import {
  MAX_ADDITIONAL_TEAM_MEMBERS,
  MAX_GITHUB_REPOSITORY_URL_LENGTH,
  MAX_HACKATHON_VIDEO_URL_LENGTH,
  MAX_TEAM_NAME_LENGTH,
  normalizeHackathonVideoUrl,
  normalizeGithubRepositoryUrl,
} from "@/lib/hackathon";
import {
  TEAM_CONTACT_FIELD_LIMITS,
  formatInternationalPhone,
  formatWhatsAppAsYouType,
  formatWhatsAppPhone,
  teamContactSchema,
  whatsAppCountryName,
  type TeamContact,
  type TeamContactInput,
} from "@/lib/team-contacts";

type PersonField = "name" | "email" | "whatsappPhone" | "socials";
type PersonErrors = Record<number, Partial<Record<PersonField, string>>>;
type Socials = { twitter?: string; linkedin?: string; githubProfile?: string };

// The single demoer uses row 0 too, so both forms share the email and social state.
const DEMOER_ROW = 0;

// A person row's input names ("whatsapp-3") and the error each one shows.
const PERSON_FIELD_BY_INPUT: Record<string, PersonField> = {
  name: "name", email: "email", whatsapp: "whatsappPhone", twitter: "socials", linkedin: "socials", githubProfile: "socials",
};

// WhatsApp numbers are read with or without a +; the demo night's phone keeps its own rules.
function formatPhoneInput(input: EventTarget | null) {
  if (!(input instanceof HTMLInputElement) || input.type !== "tel") return;
  const formatted = input.name.startsWith("whatsapp-") ? formatWhatsAppPhone(input.value) : formatInternationalPhone(input.value);
  if (formatted !== input.value) input.value = formatted;
}

// Spaces a WhatsApp number as it is typed, only at the end of the field: deleting
// or editing in the middle is left alone, so the caret never jumps.
function formatWhatsAppTyping(event: FormEvent<HTMLInputElement>) {
  const input = event.currentTarget;
  const inputType = (event.nativeEvent as InputEvent).inputType ?? "";
  if (inputType.startsWith("delete") || input.selectionStart !== input.value.length) return;
  const formatted = formatWhatsAppAsYouType(input.value);
  if (formatted !== input.value) input.value = formatted;
}

function Req() {
  return <span style={{ color: "var(--app-bad)" }}> *</span>;
}

function FieldLimitError({ field, issue }: { field: keyof typeof SUBMISSION_FIELD_LIMITS; issue: FieldLimitIssue | null }) {
  if (issue?.field !== field) return null;

  return <span id={`${field}-limit-error`} className="form-error">{issue.message}</span>;
}

type LinkError = Extract<ReturnType<typeof parseSubmissionLinks>, { ok: false }>;

const shipmasLinkFields = [
  { id: "siteUrl", label: "Site link", placeholder: "Paste your published site link", help: "Check that someone else can open your site." },
  { id: "socialPostUrl", label: "Social post link", placeholder: "Paste the link to your post", help: "Choose “Copy link” on the post where you shared your site." },
] as const;

function ShipmasFields({ email, error, nameIssue }: { email: ReactNode; error: LinkError | null; nameIssue: FieldLimitIssue | null }) {
  return (
    <div className="form-section">
      <div className="form-row form-row-2">
        <div className="field">
          <label htmlFor="name">Your name<Req /></label>
          <Input id="name" name="name" autoComplete="name" placeholder="Your full name" required
            maxLength={SUBMISSION_FIELD_LIMITS.name} aria-invalid={nameIssue?.field === "name" || undefined}
            aria-describedby={nameIssue?.field === "name" ? "name-limit-error" : undefined} />
          <FieldLimitError field="name" issue={nameIssue} />
        </div>
        {email}
      </div>
      {shipmasLinkFields.map(({ id, label, placeholder, help }) => {
        const invalid = error?.field === id;
        return (
          <div className="field" key={id} data-invalid={invalid || undefined}>
            <label htmlFor={id}>{label}<Req /></label>
            {/* A URL keyboard without the browser requiring a scheme on pasted domains. */}
            <Input id={id} name={id} inputMode="url" type="text" autoComplete="off" autoCapitalize="none"
              spellCheck={false} placeholder={placeholder} maxLength={MAX_SUBMISSION_URL_LENGTH} required
              aria-invalid={invalid || undefined} aria-describedby={`${id}-${invalid ? "error" : "help"}`} />
            {invalid
              ? <span id={`${id}-error`} className="form-error" role="alert">{error.message}</span>
              : <span id={`${id}-help`} className="muted form-help">{help}</span>}
          </div>
        );
      })}
    </div>
  );
}

function focusFirstInvalidField(form: HTMLFormElement, invalidFieldNames: Set<string>) {
  const fields = Array.from(form.elements).filter(
    (element): element is HTMLElement & { name: string } =>
      element instanceof HTMLElement &&
      "name" in element &&
      typeof element.name === "string",
  );
  const firstFieldName = firstInvalidFieldName(
    fields.map((element) => String(element.name)),
    invalidFieldNames,
  );
  const field = fields.find((element) => String(element.name) === firstFieldName);

  if (!(field instanceof HTMLElement)) return;
  requestAnimationFrame(() => field.focus());
}

const LUMA_SOCIALS_NOTE = "If you registered on Luma, we fill these in from your registration. Type here to override.";

function SocialFields({ rowId, label, error, lumaLinked = false }: { rowId: number; label: string; error?: string; lumaLinked?: boolean }) {
  const errorId = `socials-${rowId}-error`;
  const noteId = `socials-${rowId}-luma`;
  const describedBy = [error && errorId, lumaLinked && noteId].filter(Boolean).join(" ") || undefined;
  return (
    <div className="person-socials" role="group" aria-label={`${label} socials`}>
      <input
        aria-describedby={describedBy}
        aria-invalid={Boolean(error) || undefined}
        aria-label={`${label} X handle`}
        maxLength={SUBMISSION_FIELD_LIMITS.twitter}
        name={`twitter-${rowId}`}
        placeholder="X @handle"
      />
      <input
        aria-describedby={describedBy}
        aria-invalid={Boolean(error) || undefined}
        aria-label={`${label} LinkedIn`}
        maxLength={SUBMISSION_FIELD_LIMITS.linkedin}
        name={`linkedin-${rowId}`}
        placeholder="LinkedIn URL"
      />
      <input
        aria-describedby={describedBy}
        aria-invalid={Boolean(error) || undefined}
        aria-label={`${label} GitHub`}
        maxLength={SUBMISSION_FIELD_LIMITS.githubProfile}
        name={`githubProfile-${rowId}`}
        placeholder="GitHub username"
      />
      {lumaLinked ? <span className="person-socials-note" id={noteId}>{LUMA_SOCIALS_NOTE}</span> : null}
      {error ? <span className="form-error person-socials-error" id={errorId}>{error}</span> : null}
    </div>
  );
}

type Stage = FunctionReturnType<typeof api.events.getStage>;
/** What the page needs to wear the event's look: the hero and the theme. */
export type SubmissionLook = Pick<Stage["event"], "name" | "eventType" | "visualStyle" | "theme">;

export type SubmissionPageProps = {
  slug: string;
  stage: Stage | undefined;
  preview?: boolean;
  /** Read on the server, so the loading state already wears the event's look. */
  look?: SubmissionLook | null;
  submitDemo: (args: FunctionArgs<typeof api.events.submitDemo>) => Promise<unknown>;
  submitHackathon: (args: FunctionArgs<typeof api.events.submitHackathon>) => Promise<unknown>;
  onSubmitted: (participantToken: string) => void;
};

export default function ConnectedSubmissionPage({ look }: { look?: SubmissionLook | null }) {
  const params = useParams<{ slug: string }>();
  const router = useRouter();
  const stage = useQuery(api.events.getStage, { slug: params.slug });
  const submitDemo = useMutation(api.events.submitDemo);
  const submitHackathon = useMutation(api.events.submitHackathon);

  return (
    <SubmissionPage
      slug={params.slug}
      stage={stage}
      look={look}
      submitDemo={submitDemo}
      submitHackathon={submitHackathon}
      onSubmitted={(participantToken) => router.push(participantPath(params.slug, participantToken))}
    />
  );
}

export function SubmissionPage({
  slug,
  stage,
  preview = false,
  look,
  submitDemo,
  submitHackathon,
  onSubmitted,
}: SubmissionPageProps) {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [phoneError, setPhoneError] = useState("");
  const [linkError, setLinkError] = useState<LinkError | null>(null);
  const [previewAccepted, setPreviewAccepted] = useState(false);
  const [teamNameError, setTeamNameError] = useState("");
  const [personErrors, setPersonErrors] = useState<PersonErrors>({});
  // The country each row's WhatsApp number is read as, shown under it so a wrong guess is seen.
  const [whatsAppCountries, setWhatsAppCountries] = useState<Record<number, string | null>>({});
  const [personRowIds, setPersonRowIds] = useState([0]);
  const nextPersonRowId = useRef(1);
  const started = useRef(false);
  const [emails, setEmails] = useState<Record<number, string>>({});
  const [takenRows, setTakenRows] = useState<ReadonlySet<number>>(new Set());
  const [videoError, setVideoError] = useState("");
  const [githubError, setGithubError] = useState("");
  const [rulesError, setRulesError] = useState("");
  const [fieldLimitIssue, setFieldLimitIssue] = useState<FieldLimitIssue | null>(null);
  const [submissionError, setSubmissionError] = useState("");
  const [trackIds, setTrackIds] = useState<Id<"eventTracks">[]>([]);
  const isHackathon = stage?.event.eventType === "hackathon";
  const visualStyle = normalizeVisualStyle(stage?.event.visualStyle);
  const shipmasLinks = stage && usesShipmasLinks(visualStyle, stage.event.eventType);
  const isOutpost = isOutpostStyle(visualStyle);

  const setRowTaken = useCallback((rowId: number, taken: boolean) => {
    setTakenRows((current) => {
      if (current.has(rowId) === taken) return current;
      const next = new Set(current);
      if (taken) next.add(rowId);
      else next.delete(rowId);
      return next;
    });
  }, []);
  const takenHandlers = useRef(new Map<number, (taken: boolean) => void>());
  const takenHandler = (rowId: number) => {
    let handler = takenHandlers.current.get(rowId);
    if (!handler) {
      handler = (taken: boolean) => setRowTaken(rowId, taken);
      takenHandlers.current.set(rowId, handler);
    }
    return handler;
  };

  // The participant token this browser submitted with: undefined until read.
  const [remembered, setRemembered] = useState<string | null | undefined>(undefined);
  useEffect(() => setRemembered(readRememberedSubmission(slug)), [slug]);
  // Every event this page sends carries the form's id, so PostHog can tie it to the server's submission_submitted.
  useEffect(() => registerFormId(browserClientId()), []);
  const submittedView = useQuery(
    api.events.getSubmittedView,
    remembered ? { slug: slug, participantToken: remembered } : "skip",
  );
  const staleRemembered = Boolean(remembered) && (submittedView === null || submittedView?.withdrawn === true);
  useEffect(() => {
    if (!staleRemembered) return;
    forgetSubmission(slug);
    setRemembered(null);
  }, [staleRemembered, slug]);
  const lockedView = remembered && submittedView && !submittedView.withdrawn ? submittedView : null;

  if (!stage || remembered === undefined || (remembered && submittedView === undefined)) {
    const shellEvent = stage?.event ?? look;
    return shellEvent ? (
      <SubmissionShell event={shellEvent} busy>
        <FormSkeleton />
      </SubmissionShell>
    ) : (
      <main className="narrow-page">
        <section className="panel panel-pad" aria-busy style={{ width: "min(760px, 100%)" }}>
          <Skeleton w={120} h={12} radius={6} style={{ marginBottom: 18 }} />
          <FormSkeleton />
        </section>
      </main>
    );
  }

  function removePerson(rowId: number) {
    setPersonRowIds((rows) => rows.filter((id) => id !== rowId));
    setPersonErrors((current) => {
      const next = { ...current };
      delete next[rowId];
      return next;
    });
    setEmails((current) => {
      const next = { ...current };
      delete next[rowId];
      return next;
    });
    setRowTaken(rowId, false);
  }

  // An error belongs to what was typed: editing the field clears it until the next submit.
  function clearErrorFor(event: FormEvent<HTMLFormElement>) {
    if (previewAccepted) setPreviewAccepted(false);
    if (!started.current) {
      started.current = true;
      captureEvent("submission_started", { event_slug: slug });
    }
    const name = (event.target as HTMLInputElement).name;
    if (!name) return;
    const limitField = name === `email-${DEMOER_ROW}` ? "email" : name;
    if (fieldLimitIssue?.field === limitField) setFieldLimitIssue(null);
    if (linkError?.field === name) setLinkError(null);
    if (name === "phone") setPhoneError("");
    else if (name === "teamName") setTeamNameError("");
    else if (name === "githubUrl") setGithubError("");
    else if (name === "videoUrl") setVideoError("");
    else if (name === "rulesAccepted") setRulesError("");
    const match = /^([a-zA-Z]+)-(\d+)$/.exec(name);
    const field = match ? PERSON_FIELD_BY_INPUT[match[1]] : undefined;
    if (!match || !field) return;
    const rowId = Number(match[2]);
    setPersonErrors((current) => {
      if (!current[rowId]?.[field]) return current;
      const row = { ...current[rowId] };
      delete row[field];
      return { ...current, [rowId]: row };
    });
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    // Enter submits without a blur, so phones are formatted here too.
    formElement.querySelectorAll("input[type='tel']").forEach(formatPhoneInput);
    const form = new FormData(formElement);
    const read = (key: string) => String(form.get(key) ?? "").trim();
    const socialsFor = (rowId: number): Socials => ({
      twitter: read(`twitter-${rowId}`) || undefined,
      linkedin: read(`linkedin-${rowId}`) || undefined,
      githubProfile: read(`githubProfile-${rowId}`) || undefined,
    });

    const rowIds = isHackathon ? personRowIds : [DEMOER_ROW];
    const phone = read("phone");
    const teamName = read("teamName");
    const githubUrl = read("githubUrl");
    const rulesAccepted = form.get("rulesAccepted") === "on";
    const videoUrl = read("videoUrl");
    const presenterSocials = socialsFor(rowIds[0]);
    const links = shipmasLinks ? parseSubmissionLinks(read("siteUrl"), read("socialPostUrl")) : null;
    const lengthIssue = firstFieldLimitIssue({
      ...(isHackathon ? {} : { name: read("name"), phone, email: read(`email-${DEMOER_ROW}`) }),
      demoTitle: read("demoTitle"),
      description: read("description"),
    });

    setPhoneError("");
    setLinkError(links && !links.ok ? links : null);
    setTeamNameError("");
    setPersonErrors({});
    setVideoError("");
    setGithubError("");
    setRulesError("");
    setFieldLimitIssue(lengthIssue);
    setSubmissionError("");

    let valid = true;
    const invalidFieldNames = new Set<string>();
    const nextPersonErrors: PersonErrors = {};
    const personError = (rowId: number, field: PersonField, message: string, fieldName: string) => {
      nextPersonErrors[rowId] ??= {};
      nextPersonErrors[rowId][field] ??= message;
      invalidFieldNames.add(fieldName);
      valid = false;
    };
    if (lengthIssue) {
      invalidFieldNames.add(lengthIssue.field);
      valid = false;
    }
    if (links && !links.ok) {
      invalidFieldNames.add(links.field);
      valid = false;
    }
    if (!isHackathon && !shipmasLinks && !isValidPhone(phone)) {
      setPhoneError("Enter a valid phone number (7-15 digits).");
      invalidFieldNames.add("phone");
      valid = false;
    }

    // At least one social for the presenter, so the event team can connect after.
    if (!shipmasLinks && !presenterSocials.twitter && !presenterSocials.linkedin && !presenterSocials.githubProfile) {
      personError(rowIds[0], "socials", "Add at least one of X, LinkedIn or GitHub so the team can connect with you after.", `twitter-${rowIds[0]}`);
    }
    for (const rowId of rowIds) {
      const message = socialLinksError(socialsFor(rowId));
      if (message) personError(rowId, "socials", message, `twitter-${rowId}`);
    }

    // Emails: each person needs their own, and none may already be in the event.
    const seenEmails = new Map<string, number>();
    for (const rowId of rowIds) {
      const key = emailKey(emails[rowId] ?? "");
      if (!key) continue;
      if (seenEmails.has(key)) personError(rowId, "email", "Each person needs a different email.", `email-${rowId}`);
      seenEmails.set(key, rowId);
      if (takenRows.has(rowId)) {
        invalidFieldNames.add(`email-${rowId}`);
        valid = false;
      }
    }

    const parsedContacts: Array<TeamContact | null> = [];
    if (isHackathon) {
      rowIds.forEach((rowId, index) => {
        const contact: TeamContactInput = {
          name: read(`name-${rowId}`),
          email: emails[rowId] ?? "",
          whatsappPhone: read(`whatsapp-${rowId}`),
          ...(index === 0 ? {} : socialsFor(rowId)),
        };
        const result = teamContactSchema.safeParse(contact);
        if (result.success) {
          parsedContacts.push(result.data);
          return;
        }
        parsedContacts.push(null);
        for (const issue of result.error.issues) {
          const field = issue.path[0];
          if (field === "name") personError(rowId, "name", issue.message, `name-${rowId}`);
          else if (field === "email") personError(rowId, "email", issue.message, `email-${rowId}`);
          else if (field === "whatsappPhone") personError(rowId, "whatsappPhone", issue.message, `whatsapp-${rowId}`);
          else personError(rowId, "socials", issue.message, `twitter-${rowId}`);
        }
      });

      if (!teamName || teamName.length > MAX_TEAM_NAME_LENGTH) {
        setTeamNameError(`Enter a team name up to ${MAX_TEAM_NAME_LENGTH} characters.`);
        invalidFieldNames.add("teamName");
        valid = false;
      }
      if (!normalizeGithubRepositoryUrl(githubUrl)) {
        setGithubError("Enter a valid public GitHub repository URL.");
        invalidFieldNames.add("githubUrl");
        valid = false;
      }
      if (!normalizeHackathonVideoUrl(videoUrl)) {
        setVideoError("Enter a valid HTTPS video link.");
        invalidFieldNames.add("videoUrl");
        valid = false;
      }
      if (!rulesAccepted) {
        setRulesError("Confirm that your submission meets the event rules.");
        invalidFieldNames.add("rulesAccepted");
        valid = false;
      }
    }
    setPersonErrors(nextPersonErrors);
    if (!valid) {
      // Field names without their row numbers: which fields were wrong, never what was typed.
      const fields = [...new Set([...invalidFieldNames].map((name) => name.replace(/-\d+$/, "")))].sort().join(",");
      captureEvent("submission_failed", { event_slug: slug, reason: "validation", fields });
      focusFirstInvalidField(formElement, invalidFieldNames);
      return;
    }

    // The public Shipmas sample checks the links locally. It must never
    // create or remember a submission or report a simulated server error.
    if (preview && shipmasLinks) {
      setPreviewAccepted(true);
      return;
    }

    setIsSubmitting(true);

    const participantToken = randomToken(32);
    try {
      const presenter = isHackathon ? parsedContacts[0] : null;
      const additionalContacts = isHackathon ? (parsedContacts.slice(1) as TeamContact[]) : [];
      const sharedFields = {
        slug,
        participantToken,
        clientId: browserClientId(),
        name: presenter?.name ?? read("name"),
        demoTitle: links?.ok ? links.demoTitle : read("demoTitle"),
        description: read("description"),
        phone: presenter?.whatsappPhone ?? phone,
        email: presenter?.email ?? (emails[DEMOER_ROW]?.trim() || undefined),
        trackIds,
        ...presenterSocials,
      };

      const result = isHackathon
        ? await submitHackathon({
          ...sharedFields,
          teamName,
          teamMembers: additionalContacts.map((member) => member.name),
          teamMemberContacts: additionalContacts,
          githubUrl,
          rulesAccepted,
          videoUrl,
        })
        : await submitDemo({
          ...sharedFields,
          ...(links?.ok ? { siteUrl: links.siteUrl, socialPostUrl: links.socialPostUrl } : {}),
          queueOrder: randomQueueOrder(),
        });
      if (typeof result === "object" && result !== null && "emailTaken" in result) {
        setIsSubmitting(false);
        setSubmissionError(EMAIL_TAKEN_MESSAGE);
        captureEvent("submission_failed", { event_slug: slug, reason: "email_taken" });
        return;
      }
      rememberSubmission(slug, participantToken);
      onSubmitted(participantToken);
    } catch (error) {
      setIsSubmitting(false);
      captureEvent("submission_failed", { event_slug: slug, reason: "server_error" });
      setSubmissionError(convexErrorText(error) ?? "Something went wrong submitting. Please try again.");
    }
  }

  const emailField = (rowId: number, label: ReactNode, autoComplete?: string, help?: ReactNode) => (
    <SubmissionEmailField
      autoComplete={autoComplete}
      error={personErrors[rowId]?.email}
      help={help}
      id={`email-${rowId}`}
      label={label}
      maxLength={TEAM_CONTACT_FIELD_LIMITS.email}
      name={`email-${rowId}`}
      onChange={(value) => setEmails((current) => ({ ...current, [rowId]: value }))}
      onTakenChange={takenHandler(rowId)}
      placeholder="you@example.com"
      slug={slug}
      value={emails[rowId] ?? ""}
    />
  );

  return (
    <SubmissionShell event={stage.event}>
        {lockedView && remembered ? (
          <SubmittedView
            onStartOver={() => {
              forgetSubmission(slug);
              setRemembered(null);
            }}
            participantToken={remembered}
            slug={slug}
            view={lockedView}
          />
        ) : (
        <>
        <div>
          {isOutpost ? (
            <p className="outpost-event-kicker">
              {isHackathon ? "Hackathon submission" : "Demo queue submission"} · {stage.event.name}
            </p>
          ) : null}
          <h1>
            {isOutpost && isHackathon
              ? "Tell us what you built"
              : isHackathon
                ? "Submit your hackathon project."
                : shipmasLinks ? "Show us what you built." : "Submit your demo."}
          </h1>
        </div>
        <p className="lead">
          {shipmasLinks
            ? "Share your site and social post. We’ll email you a private link to check if you’re in the lineup."
            : isHackathon
              ? "Submit once for your team. We email you a copy and your private status link."
              : "We email you a copy and your private status link. The Meet link appears there once you are listed as a demoer."}
        </p>

        {stage.event.submissionsClosed ? (
          <Alert className="mt-6" role="status">
            <LockKeyholeIcon />
            <AlertTitle>Submissions are closed</AlertTitle>
            <AlertDescription>
              This event is no longer accepting new {isHackathon ? "projects" : "demos"}.
            </AlertDescription>
          </Alert>
        ) : (
        <form className="form form-compact" onSubmit={onSubmit} onChange={clearErrorFor} onBlur={(blurEvent: FocusEvent<HTMLFormElement>) => formatPhoneInput(blurEvent.target)} style={{ marginTop: 24 }}>
          {shipmasLinks ? (
            <ShipmasFields email={emailField(DEMOER_ROW, <>Email<Req /></>, "email")} error={linkError} nameIssue={fieldLimitIssue} />
          ) : (
          <div className="form-section">
            <h2>{isHackathon ? "Project" : "Your demo"}</h2>

            {isHackathon ? (
              <div className="form-row form-row-2">
                <div className="field">
                  <label htmlFor="teamName">Team name<Req /></label>
                  <input
                    id="teamName"
                    name="teamName"
                    placeholder="Your team name"
                    maxLength={MAX_TEAM_NAME_LENGTH}
                    required
                    aria-invalid={Boolean(teamNameError) || undefined}
                    aria-describedby={teamNameError ? "team-name-error" : undefined}
                  />
                  {teamNameError ? <span id="team-name-error" className="form-error">{teamNameError}</span> : null}
                </div>
                <div className="field">
                  <label htmlFor="demoTitle">Project name<Req /></label>
                  <input
                    id="demoTitle"
                    name="demoTitle"
                    placeholder="What did your team build?"
                    maxLength={SUBMISSION_FIELD_LIMITS.demoTitle}
                    required
                    aria-invalid={fieldLimitIssue?.field === "demoTitle" || undefined}
                    aria-describedby={fieldLimitIssue?.field === "demoTitle" ? "demoTitle-limit-error" : undefined}
                  />
                  <FieldLimitError field="demoTitle" issue={fieldLimitIssue} />
                </div>
              </div>
            ) : (
              <>
                <div className="form-row form-row-2">
                  <div className="field">
                    <label htmlFor="name">Your name<Req /></label>
                    <input
                      id="name"
                      name="name"
                      placeholder="Your full name"
                      autoComplete="name"
                      maxLength={SUBMISSION_FIELD_LIMITS.name}
                      required
                      aria-invalid={fieldLimitIssue?.field === "name" || undefined}
                      aria-describedby={fieldLimitIssue?.field === "name" ? "name-limit-error" : undefined}
                    />
                    <FieldLimitError field="name" issue={fieldLimitIssue} />
                  </div>
                  <div className="field">
                    <label htmlFor="phone">Phone number<Req /></label>
                    <input
                      id="phone"
                      name="phone"
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel"
                      placeholder="+1 555 123 4567"
                      maxLength={SUBMISSION_FIELD_LIMITS.phone}
                      required
                      aria-invalid={Boolean(phoneError || fieldLimitIssue?.field === "phone") || undefined}
                      aria-describedby={phoneError ? "phone-error" : fieldLimitIssue?.field === "phone" ? "phone-limit-error" : undefined}
                    />
                    <FieldLimitError field="phone" issue={fieldLimitIssue} />
                    {phoneError ? <span id="phone-error" className="form-error">{phoneError}</span> : null}
                  </div>
                </div>
                <div className="form-row">
                  {emailField(DEMOER_ROW, <>Email<Req /></>, "email", "We email your status link here after you submit.")}
                </div>
                <div className="form-row">
                  <div className="field">
                    <label htmlFor="demoTitle">Demo title<Req /></label>
                    <input
                      id="demoTitle"
                      name="demoTitle"
                      placeholder="What are you demoing?"
                      maxLength={SUBMISSION_FIELD_LIMITS.demoTitle}
                      required
                      aria-invalid={fieldLimitIssue?.field === "demoTitle" || undefined}
                      aria-describedby={fieldLimitIssue?.field === "demoTitle" ? "demoTitle-limit-error" : undefined}
                    />
                    <FieldLimitError field="demoTitle" issue={fieldLimitIssue} />
                  </div>
                </div>
              </>
            )}

            <div className="form-row">
              <div className="field">
                <label htmlFor="description">{isHackathon ? "Project description" : "Short description"}<Req /></label>
                <textarea
                  id="description"
                  name="description"
                  rows={3}
                  placeholder={
                    isHackathon
                      ? "One or two lines: what it does, the problem it solves, what makes it different"
                      : "One or two lines about what you will show"
                  }
                  maxLength={SUBMISSION_FIELD_LIMITS.description}
                  required
                  aria-invalid={fieldLimitIssue?.field === "description" || undefined}
                  aria-describedby={fieldLimitIssue?.field === "description" ? "description-limit-error" : undefined}
                />
                <FieldLimitError field="description" issue={fieldLimitIssue} />
              </div>
            </div>

            <div className="form-row">
              <TrackPicker tracks={stage.event.tracks} value={trackIds} onChange={setTrackIds} disabled={isSubmitting} />
            </div>

            {isHackathon ? (
              <div className="form-row form-row-2">
                <div className="field">
                  <label htmlFor="githubUrl">Public GitHub repository<Req /></label>
                  <input
                    id="githubUrl"
                    name="githubUrl"
                    type="url"
                    inputMode="url"
                    placeholder="https://github.com/team/project"
                    maxLength={MAX_GITHUB_REPOSITORY_URL_LENGTH}
                    required
                    aria-invalid={Boolean(githubError) || undefined}
                    aria-describedby={describedByIds("github-help", githubError && "github-error")}
                  />
                  <span id="github-help" className="muted form-help">
                    Everything judges need to understand and run it must be in the README.
                  </span>
                  {githubError ? <span id="github-error" className="form-error">{githubError}</span> : null}
                </div>
                <div className="field">
                  <label htmlFor="videoUrl">Demo video link<Req /></label>
                  <input
                    id="videoUrl"
                    name="videoUrl"
                    type="url"
                    inputMode="url"
                    placeholder="YouTube, Loom or Google Drive link"
                    maxLength={MAX_HACKATHON_VIDEO_URL_LENGTH}
                    required
                    aria-invalid={Boolean(videoError) || undefined}
                    aria-describedby={describedByIds("video-help", videoError && "video-error")}
                  />
                  <span id="video-help" className="muted form-help">
                    Up to 90 seconds of the working product, no slides. Judges must be able to open it without asking for access.
                  </span>
                  {videoError ? <span id="video-error" className="form-error">{videoError}</span> : null}
                </div>
              </div>
            ) : (
              <div className="form-row">
                <div className="field">
                  <span className="field-label" id="demoer-socials-label">Socials</span>
                  <SocialFields error={personErrors[DEMOER_ROW]?.socials} label="Your" lumaLinked={stage.event.lumaLinked} rowId={DEMOER_ROW} />
                  <span className="muted form-help">Add at least one so the event team can connect with you after.</span>
                </div>
              </div>
            )}
          </div>
          )}

          {isHackathon ? (
            <div className="form-section">
              <div className="form-section-heading">
                <h2 id="team-members-label">Team members<Req /></h2>
                <span className="muted form-help">
                  The first person presents. Up to {MAX_ADDITIONAL_TEAM_MEMBERS + 1} people.
                </span>
              </div>
              <div className="person-list" role="group" aria-labelledby="team-members-label">
                {personRowIds.map((rowId, index) => {
                  const errors = personErrors[rowId] ?? {};
                  const isPresenter = index === 0;
                  const label = isPresenter ? "Presenter" : `Member ${index + 1}`;
                  return (
                    <div className="person-card" key={rowId}>
                      <div className="person-card-header">
                        <strong>{label}</strong>
                        {!isPresenter ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Remove ${label.toLowerCase()}`}
                            onClick={() => removePerson(rowId)}
                          >
                            <Trash2 />
                          </Button>
                        ) : null}
                      </div>
                      <div className="form-row form-row-3">
                        <div className="field">
                          <label htmlFor={`name-${rowId}`}>Name<Req /></label>
                          <input
                            id={`name-${rowId}`}
                            name={`name-${rowId}`}
                            placeholder="Sam Lee"
                            autoComplete={isPresenter ? "name" : "off"}
                            maxLength={TEAM_CONTACT_FIELD_LIMITS.name}
                            required
                            aria-invalid={Boolean(errors.name) || undefined}
                            aria-describedby={errors.name ? `name-${rowId}-error` : undefined}
                          />
                          {errors.name ? <span id={`name-${rowId}-error`} className="form-error">{errors.name}</span> : null}
                        </div>
                        {emailField(rowId, <>Email<Req /></>, isPresenter ? "email" : "off", isPresenter ? "We email the team's status link here after you submit." : undefined)}
                        <div className="field">
                          <label htmlFor={`whatsapp-${rowId}`}>WhatsApp number<Req /></label>
                          <input
                            id={`whatsapp-${rowId}`}
                            name={`whatsapp-${rowId}`}
                            type="tel"
                            inputMode="tel"
                            placeholder="+44 7700 900123"
                            autoComplete={isPresenter ? "tel" : "off"}
                            maxLength={TEAM_CONTACT_FIELD_LIMITS.whatsappPhone}
                            required
                            onInput={(inputEvent: FormEvent<HTMLInputElement>) => {
                              formatWhatsAppTyping(inputEvent);
                              const country = whatsAppCountryName(inputEvent.currentTarget.value);
                              setWhatsAppCountries((current) => (current[rowId] === country ? current : { ...current, [rowId]: country }));
                            }}
                            aria-invalid={Boolean(errors.whatsappPhone) || undefined}
                            aria-describedby={errors.whatsappPhone ? `whatsapp-${rowId}-error` : whatsAppCountries[rowId] ? `whatsapp-${rowId}-country` : undefined}
                          />
                          {errors.whatsappPhone ? <span id={`whatsapp-${rowId}-error`} className="form-error">{errors.whatsappPhone}</span>
                            : whatsAppCountries[rowId] ? <span id={`whatsapp-${rowId}-country`} className="muted form-help">{whatsAppCountries[rowId]} number</span> : null}
                        </div>
                      </div>
                      <SocialFields error={errors.socials} label={label} lumaLinked={stage.event.lumaLinked} rowId={rowId} />
                    </div>
                  );
                })}
                <div className="person-list-footer">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={personRowIds.length >= MAX_ADDITIONAL_TEAM_MEMBERS + 1}
                    onClick={() => {
                      const nextId = nextPersonRowId.current;
                      nextPersonRowId.current += 1;
                      setPersonRowIds((rows) => [...rows, nextId]);
                    }}
                  >
                    <Plus />
                    Add team member
                  </Button>
                  <span className="muted form-help">The presenter needs at least one social link.</span>
                </div>
              </div>
            </div>
          ) : null}

          {isHackathon ? (
            <div className="submission-confirmation">
              <input
                id="rulesAccepted"
                name="rulesAccepted"
                type="checkbox"
                aria-invalid={Boolean(rulesError) || undefined}
                aria-describedby={rulesError ? "rules-error" : undefined}
              />
              <label htmlFor="rulesAccepted">
                I confirm that our team and project meet the event rules, that this submission is accurate, and that the organisers may judge and present it as a hackathon entry.
              </label>
              {rulesError ? <span id="rules-error" className="form-error">{rulesError}</span> : null}
            </div>
          ) : null}

          {submissionError ? <p role="alert" className="form-error">{submissionError}</p> : null}

          <div className="actions">
            <button className="button" disabled={isSubmitting} type="submit">
              {isSubmitting
                ? "Submitting..."
                : isHackathon
                  ? "Submit project"
                  : shipmasLinks ? "Submit my links" : "Join the queue"}
            </button>
            {preview && shipmasLinks && (
              <span className="muted form-help self-center" role="status">
                {previewAccepted ? "Preview accepted both links. Nothing was sent." : "Preview only. Nothing will be sent."}
              </span>
            )}
          </div>
        </form>
        )}
        </>
        )}
    </SubmissionShell>
  );
}

/**
 * The event's page around the form: its look, its hero and the panel. The
 * loading state uses it too, so the page does not change style as it loads.
 */
function SubmissionShell({ event, busy = false, children }: { event: SubmissionLook; busy?: boolean; children: ReactNode }) {
  const visualStyle = normalizeVisualStyle(event.visualStyle);
  const isOutpost = isOutpostStyle(visualStyle);
  const isAstra = visualStyle === "astra";
  const isDevDay = visualStyle === "devday";
  const isShipmas = visualStyle === "shipmas";
  const rootProps = eventRootProps(visualStyle, event.theme);
  const split = rootProps["data-event-shell"] === "split";
  const isHackathon = event.eventType === "hackathon";
  return (
    <main data-event-style={visualStyle} {...rootProps} className={split ? `${visualStyle}-public-page` : "narrow-page"} data-visual-style={visualStyle}>
      {isShipmas ? <ShipmasPoster /> : null}
      {isDevDay ? <DevDayHero eventName={event.name} eventType={event.eventType} mode="submission" /> : null}
      {isAstra ? <AstraHero eventName={event.name} eventType={event.eventType} mode="submission" /> : null}
      {isOutpost ? <OutpostHero eventName={event.name} eventType={event.eventType} mode="submission" /> : null}
      <section
        aria-busy={busy || undefined}
        className={cn("panel panel-pad", split && `${visualStyle}-content`)}
        style={split ? undefined : { width: "min(760px, 100%)" }}
      >
        {isShipmas ? <ShipmasTicket name={event.name} /> : null}
        {visualStyle === "neutral" ? <p className="neutral-event-name">{event.name}</p> : null}
        {visualStyle === "codex" ? <Brand label={event.name} /> : null}
        {isAstra ? <p className="astra-eyebrow">{event.name}</p> : null}
        {isDevDay ? (
          <p className="devday-eyebrow">{isHackathon ? "Community hackathon" : "Demo queue"} / Submission</p>
        ) : null}
        {children}
      </section>
    </main>
  );
}

/** The form's shape while it loads: title, lead, a section of fields and the button. */
function FormSkeleton() {
  const field = (height: number) => (
    <div className="field">
      <Skeleton w={96} h={12} radius={6} />
      <Skeleton h={height} radius={10} />
    </div>
  );
  return (
    <>
      <Skeleton w="62%" h={36} radius={10} style={{ marginBottom: 14 }} />
      <Skeleton w="88%" h={18} radius={8} />
      <div className="form form-compact" style={{ marginTop: 24 }} aria-hidden>
        <div className="form-section">
          <Skeleton w={110} h={20} radius={6} />
          <div className="form-row form-row-2">{field(44)}{field(44)}</div>
          <div className="form-row">{field(88)}</div>
          <div className="form-row form-row-2">{field(44)}{field(44)}</div>
        </div>
        <div className="actions"><Skeleton w={160} h={44} radius={10} /></div>
      </div>
    </>
  );
}

function describedByIds(...ids: Array<string | false | undefined>) {
  return ids.filter(Boolean).join(" ") || undefined;
}
