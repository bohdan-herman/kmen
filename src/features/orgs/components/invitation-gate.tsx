"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";

import type { Result } from "@/server/errors";
import { formatDate, type UiLocale } from "@/shared/format";
import { fill, taggedSegments } from "@/shared/i18n/copy";
import { buttonClasses } from "@/shared/ui/styles";

import type { InvitationPreviewDto } from "../server/invitations";
import { AcceptInvitation, type AcceptInvitationCopy } from "./accept-invitation";

/** Rendered on the server (src/features/orgs/server/copy.ts); `{…}` placeholders and `<tag>` names are filled here. */
export interface InvitationGateCopy {
  checking: string;
  /** `{inviter}` `{org}` `{role}`, `<orgName>` */
  invitation: string;
  /** `{inviter}` `{org}` `{advisor}`, `<orgName>` `<advisorName>` */
  invitationAdvisor: string;
  /** `{org}` `{role}`, `<orgName>` */
  invitationNoInviter: string;
  roles: Record<"owner" | "manager" | "advisor", string>;
  /** `{date}` */
  expired: string;
  used: string;
  invalid: string;
  unavailable: string;
  /** The way out of a dead link: sign in, or the app when signed in. */
  leave: string;
  accept: AcceptInvitationCopy;
}

interface InvitationGateProps {
  copy: InvitationGateCopy;
  locale: UiLocale;
  /** Signed-in visitors accept here; others get `signIn` (rendered by the page). */
  signedIn: boolean;
  /** Sign-in and sign-up for visitors without a session. */
  signIn: ReactNode;
  /** "Signed in as …, not you?" for visitors with a session. */
  account: ReactNode;
  preview: (token: unknown) => Promise<Result<InvitationPreviewDto>>;
  accept: (token: string) => Promise<Result<null>>;
}

type Phase = { kind: "checking" } | { kind: "failed" } | { kind: "ready"; token: string; preview: InvitationPreviewDto };

/**
 * Survives the trip through sign-in or sign-up in the same tab, so the token
 * never has to travel in a `next=` query string (ADR 0017 pattern, T-AUTH-05).
 */
export const INVITATION_STORAGE_KEY = "kmen.invitation";

const TOKEN = /^[A-Za-z0-9_-]{43}$/;

function readStored(): string | null {
  try {
    return window.sessionStorage.getItem(INVITATION_STORAGE_KEY);
  } catch {
    return null;
  }
}

function store(token: string | null): void {
  try {
    if (token === null) {
      window.sessionStorage.removeItem(INVITATION_STORAGE_KEY);
    } else {
      window.sessionStorage.setItem(INVITATION_STORAGE_KEY, token);
    }
  } catch {
    // Storage can be disabled; the visitor then needs the link again after signing in.
  }
}

/** Names in font-medium; short ones never break, so "s.r.o." cannot start a line (04 §1). */
function NameTag({ children }: { children: string }) {
  return <span className={children.length < 40 ? "font-medium whitespace-nowrap" : "font-medium"}>{children}</span>;
}

function Sentence({ template, values }: { template: string; values: Record<string, string> }) {
  return (
    <p className="max-w-prose text-md">
      {taggedSegments(fill(template, values)).map((segment, index) =>
        segment.tag === null ? segment.text : <NameTag key={index}>{segment.text}</NameTag>,
      )}
    </p>
  );
}

/**
 * The invitation page (04-screens §1). The link carries its token in the URL
 * fragment, which browsers never send to a server, so it cannot reach request
 * logs: it is read once, removed from the address bar and history, kept in
 * this tab's session storage across sign-in, and posted only in server-action
 * bodies.
 */
export function InvitationGate({ copy, locale, signedIn, signIn, account, preview, accept }: InvitationGateProps) {
  // A ref survives the development double-run of effects, which would
  // otherwise find the fragment already removed.
  const token = useRef<string | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "checking" });

  useEffect(() => {
    const fromFragment = window.location.hash.slice(1);
    token.current ??= fromFragment !== "" ? fromFragment : (readStored() ?? "");
    window.history.replaceState(null, "", window.location.pathname);
    const current = token.current;
    if (!TOKEN.test(current)) {
      store(null);
      setPhase({ kind: "ready", token: current, preview: { status: "invalid" } });
      return undefined;
    }
    store(current);
    let active = true;
    preview(current).then(
      (result) => {
        if (!active) {
          return;
        }
        if (!result.ok) {
          setPhase({ kind: "failed" });
          return;
        }
        if (result.value.status !== "valid") {
          store(null);
        }
        setPhase({ kind: "ready", token: current, preview: result.value });
      },
      () => active && setPhase({ kind: "failed" }),
    );
    return () => {
      active = false;
    };
  }, [preview]);

  if (phase.kind === "checking") {
    return (
      <p role="status" className="text-md text-fg-muted">
        {copy.checking}
      </p>
    );
  }

  const leave = (
    <p>
      <a href={signedIn ? "/app" : "/sign-in"} className={buttonClasses("link")}>
        {copy.leave}
      </a>
    </p>
  );
  if (phase.kind === "failed" || phase.preview.status !== "valid") {
    const message =
      phase.kind === "failed"
        ? copy.unavailable
        : phase.preview.status === "expired"
          ? fill(copy.expired, { date: formatDate(phase.preview.expiresAt, locale) })
          : phase.preview.status === "used"
            ? copy.used
            : copy.invalid;
    return (
      <div className="flex flex-col gap-4">
        <p role="alert" className="max-w-prose text-md text-fg-muted">
          {message}
        </p>
        {leave}
      </div>
    );
  }

  const { preview: invitation } = phase;
  const role = copy.roles[invitation.role];
  const sentence =
    invitation.inviterName === null ? (
      <Sentence template={copy.invitationNoInviter} values={{ org: invitation.orgName, role }} />
    ) : invitation.advisorName === null ? (
      <Sentence template={copy.invitation} values={{ inviter: invitation.inviterName, org: invitation.orgName, role }} />
    ) : (
      <Sentence
        template={copy.invitationAdvisor}
        values={{ inviter: invitation.inviterName, org: invitation.orgName, advisor: invitation.advisorName }}
      />
    );

  return (
    <>
      {sentence}
      {signedIn ? (
        <section className="flex flex-col gap-3">
          {account}
          <AcceptInvitation
            copy={copy.accept}
            token={phase.token}
            accept={(value) => {
              // Accepting redirects on success, so the link is forgotten first.
              store(null);
              return accept(value);
            }}
          />
        </section>
      ) : (
        signIn
      )}
    </>
  );
}
