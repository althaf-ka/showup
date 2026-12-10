import { Shield } from "lucide-react";
import { useRef, useState } from "react";
import type { Match } from "@showup/shared";
import { errorMessage } from "./api";
import type { ShowUpClient } from "./api";
import { Button, Dialog, ErrorText, Icon } from "./ui";

export function Safety({ person, client, sessionId, blocked }: {
  person: Match["companion"]; client: ShowUpClient; sessionId?: string; blocked: () => Promise<void>;
}) {
  const [panel, setPanel] = useState<"actions" | "block" | "report" | "reported">();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);

  function close() {
    setPanel(undefined);
    setError("");
    setReason("");
    requestAnimationFrame(() => trigger.current?.focus());
  }

  async function submit() {
    setBusy(true);
    setError("");
    try {
      if (panel === "block") {
        await client.block({ userId: person.id });
        close();
        await blocked();
      } else {
        await client.report({ userId: person.id, reason: reason.trim(), sessionId });
        setPanel("reported");
      }
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  const title = { actions: "Safety", block: "Block this person?", report: "Report this person", reported: "Report submitted" };
  return <>
    <button type="button" className="button button--secondary" ref={trigger} aria-haspopup="dialog"
      onClick={() => setPanel("actions")}><Icon as={Shield} /> Safety</button>
    {panel && <Dialog key={panel} title={title[panel]} close={() => { if (!busy) close(); }}>
      {panel === "actions" && <>
        <Button tone="danger" onClick={() => setPanel("block")}>Block</Button>
        <Button onClick={() => setPanel("report")}>Report</Button>
        <Button tone="plain" onClick={close}>Close</Button>
      </>}
      {panel === "block" && <>
        <p>Blocking {person.displayName} ends your connection and any current workout with them.</p>
        {error && <ErrorText>{error}</ErrorText>}
        <Button tone="danger" busy={busy} onClick={() => void submit()}>Block {person.displayName}</Button>
        <Button tone="plain" disabled={busy} onClick={close}>Cancel</Button>
      </>}
      {panel === "report" && <form className="stack" onSubmit={(event) => {
        event.preventDefault();
        if (reason.trim()) void submit();
      }}>
        <p>Your report is private.</p>
        <label className="field">Reason
          <textarea value={reason} required rows={4} maxLength={500} onChange={(event) => {
            setReason(event.target.value);
            event.target.setCustomValidity(event.target.value.trim() ? "" : "Enter a reason.");
          }} />
        </label>
        {error && <ErrorText>{error}</ErrorText>}
        <Button tone="primary" busy={busy} type="submit">Submit report</Button>
        <Button tone="plain" disabled={busy} onClick={close}>Cancel</Button>
      </form>}
      {panel === "reported" && <>
        <p>Thanks for letting us know. Your report was submitted privately.</p>
        <Button tone="primary" onClick={close}>Done</Button>
      </>}
    </Dialog>}
  </>;
}
