"use client";

import { useRef } from "react";
import { Icon } from "@/components/Icon";
import { toast } from "@/components/Toast";
import { POLL_RULES } from "@/lib/poll-rules";

/** the answers people can choose from: add as many as the contract takes, or paste a list, one per line */
export function AnswerRows({ rows, setRows }: { rows: string[]; setRows: (rows: string[]) => void }) {
  const inputs = useRef<(HTMLInputElement | null)[]>([]);
  const added = useRef(false);
  const full = rows.length >= POLL_RULES.answers;
  const add = () => {
    if (full) return;
    added.current = true;
    setRows([...rows, ""]);
  };
  return (
    <fieldset>
      <legend className="text-[14px] text-dim">Answers to choose from</legend>
      <ol className="mt-1.5 space-y-2">
        {rows.map((row, i) => (
          <li key={i} className="flex items-center gap-2">
            <input
              className="input min-w-0 flex-1"
              aria-label={`Answer ${i + 1}`}
              placeholder={`Answer ${i + 1}`}
              autoComplete="off"
              maxLength={POLL_RULES.answer}
              value={row}
              ref={(el) => {
                inputs.current[i] = el;
                if (el && added.current && i === rows.length - 1) {
                  added.current = false;
                  el.focus();
                }
              }}
              onChange={(e) => setRows(rows.map((r, k) => (k === i ? e.target.value : r)))}
              onKeyDown={(e) => {
                // Enter goes on to the next answer instead of opening the vote
                if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                e.preventDefault();
                if (i + 1 < rows.length) inputs.current[i + 1]?.focus();
                else if (row.trim()) add();
              }}
              onPaste={(e) => {
                const lines = e.clipboardData.getData("text").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
                if (lines.length < 2) return;
                e.preventDefault();
                const next = [...rows.slice(0, i), ...(row.trim() ? [row] : []), ...lines, ...rows.slice(i + 1).filter((r) => r.trim())];
                // never cut a list short in silence: an open vote can't be changed any more
                if (next.length > POLL_RULES.answers) toast.bad("That list is too long", `It would make ${next.length} answers. A vote can have ${POLL_RULES.answers} at most, so nothing was added.`);
                else setRows(next);
              }}
            />
            <button
              type="button"
              className="grid size-11 shrink-0 place-items-center rounded-lg text-mute transition-colors hover:text-text disabled:opacity-30"
              aria-label={`Remove answer ${i + 1}`}
              disabled={rows.length <= 2}
              onClick={() => setRows(rows.filter((_, k) => k !== i))}
            >
              <Icon name="close" />
            </button>
          </li>
        ))}
      </ol>
      {full ? (
        <p className="mt-2.5 text-[13px] text-mute">That is the most a vote can have.</p>
      ) : (
        <button type="button" className="btn btn-ghost mt-2.5" onClick={add}>
          Add an answer
        </button>
      )}
    </fieldset>
  );
}
