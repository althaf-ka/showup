import { Check, type LucideIcon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import type { QueueInput } from "@showup/shared";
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

type AvatarPerson = { displayName: string; imageUrl?: string | null };

export function Avatar({ person, className = "", label }: { person: AvatarPerson; className?: string; label?: string }) {
  const { imageUrl } = person;
  const [failedUrl, setFailedUrl] = useState<string>();
  const initials = person.displayName.trim().split(/\s+/).slice(0, 2).map((part) => Array.from(part)[0]).join("");
  return (
    <span className={`avatar ${className}`} role={label ? "img" : undefined} aria-label={label} aria-hidden={!label || undefined}>
      {imageUrl && imageUrl !== failedUrl ? <img key={imageUrl} src={imageUrl} alt="" referrerPolicy="no-referrer"
        onError={() => setFailedUrl(imageUrl)} /> : initials}
    </span>
  );
}

export function Identity({ person, local, status }: { person: AvatarPerson; local?: boolean; status?: string }) {
  return (
    <div className="identity">
      <Avatar person={person} className={status === "Speaking" ? "speaking" : undefined} />
      <p className="identity-name">{person.displayName}</p>
      {local && <span className="you-label">You</span>}
      {status && <span className="audio-status">{status}</span>}
    </div>
  );
}

export function Overflow({ label, trigger, children, className = "" }: {
  label: string; trigger: ReactNode; children: ReactNode; className?: string;
}) {
  const [open, setOpen] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    function dismiss(event: PointerEvent) {
      if (event.target instanceof Element && !container.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open]);

  return (
    <div className={`overflow ${className}`} ref={container} onBlur={(event) => {
      const next = event.relatedTarget;
      if (next instanceof Element && !event.currentTarget.contains(next)) setOpen(false);
    }} onKeyDown={(event) => {
      if (event.key !== "Escape" || !open || (event.target instanceof Element && event.target.closest("dialog"))) return;
      event.preventDefault();
      setOpen(false);
      toggle.current?.focus();
    }}>
      <button type="button" className="icon-button" ref={toggle} aria-label={label}
        aria-expanded={open} aria-controls={id} onClick={() => setOpen((value) => !value)}>
        {trigger}
      </button>
      <div id={id} className="overflow-actions" hidden={!open}>{children}</div>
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
