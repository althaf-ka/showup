import { Check, type LucideIcon } from "lucide-react";
import { useEffect, useId, useRef } from "react";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import type { Match, QueueInput } from "@showup/shared";
const durations = [10, 15, 20] as const;
type Duration = QueueInput["durationMinutes"];

export function Icon({ as: Glyph }: { as: LucideIcon }) {
  return <Glyph aria-hidden="true" size={20} strokeWidth={2} />;
}

export function Wordmark() {
  return <span className="wordmark">ShowUp<span aria-hidden="true">.</span></span>;
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  tone?: "primary" | "secondary" | "plain" | "danger";
  busy?: boolean;
};

export function Button({ tone = "secondary", busy, className = "", children, ...props }: ButtonProps) {
  return (
    <button {...props} type={props.type ?? "button"} disabled={props.disabled || busy}
      aria-busy={busy || undefined} className={`button button--${tone} ${className}`}>
      {children}
    </button>
  );
}

export function ErrorText({ children, id }: { children?: ReactNode; id?: string }) {
  return <p id={id} className="field-error" role="alert">{children}</p>;
}

export function Choice({ name, value, checked, onChange, children, detail }: {
  name: string; value: string; checked: boolean; onChange: () => void; children: ReactNode; detail?: string;
}) {
  return (
    <label className="choice">
      <input type="radio" name={name} value={value} checked={checked} onChange={onChange} />
      <span className="choice-content">
        <span>{children}</span>
        {detail && <small>{detail}</small>}
      </span>
      <span className="choice-check"><Icon as={Check} /></span>
    </label>
  );
}

export function DurationPicker({ value, onChange }: { value: Duration; onChange: (value: Duration) => void }) {
  const name = useId();
  return (
    <fieldset>
      <legend>Duration</legend>
      <div className="duration-options">
        {durations.map((duration) => (
          <label className="duration-option" key={duration}>
            <input type="radio" name={name} value={duration} checked={duration === value}
              onChange={() => onChange(duration)} />
            <span>{duration} <small>min</small></span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function Identity({ person, local, status }: { person: Pick<Match["companion"], "displayName">; local?: boolean; status?: string }) {
  const initials = person.displayName.trim().split(/\s+/).slice(0, 2).map((part) => Array.from(part)[0]).join("");
  return (
    <div className="identity">
      <div className={status === "Speaking" ? "initials speaking" : "initials"} aria-hidden="true">{initials}</div>
      <p className="identity-name">{person.displayName}</p>
      {local && <span className="you-label">You</span>}
      {status && <span className="audio-status">{status}</span>}
    </div>
  );
}

export function Dialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const titleId = useId();

  useEffect(() => {
    const node = dialog.current;
    const opener = document.activeElement;
    node?.showModal();
    heading.current?.focus();
    return () => {
      node?.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);

  return (
    <dialog ref={dialog} aria-labelledby={titleId} onCancel={(event) => { event.preventDefault(); close(); }}>
      <div className="dialog-content">
        <h2 id={titleId} ref={heading} tabIndex={-1}>{title}</h2>
        {children}
      </div>
    </dialog>
  );
}
