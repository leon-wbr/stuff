import { comboLabel, globalCombo, shortcutLabel } from "@stuff/core/keys";
import { logItems, saveSettings } from "@stuff/core/ops";
import { DEFAULT_THEME } from "@stuff/core/theme";
import { Button } from "@stuff/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@stuff/ui/components/dialog";
import { Input } from "@stuff/ui/components/input";
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState, type ReactNode } from "react";
import { Stuff, themesFolder, useChange, useWorld } from "./app.ts";
import { useThemes } from "./themes.ts";
import { usePanel } from "./ui.tsx";

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2 border-t pt-4 first:border-t-0 first:pt-0">
      <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        {title}
      </h3>
      {children}
    </section>
  );
}

export function KeySetup() {
  const [nsec, setNsec] = useState("");
  const { npub, keyError } = Stuff.useSelector((s) => s.context);
  const saving = Stuff.useSelector(
    (s) => s.matches({ key: "creating" }) || s.matches({ key: "importing" }),
  );
  const { send } = Stuff.useActorRef();
  if (npub)
    return (
      <p className="text-ui">
        Your key:{" "}
        <span className="selectable font-mono text-xs break-all text-muted-foreground">{npub}</span>
      </p>
    );
  return (
    <>
      <p className="text-ui text-muted-foreground">
        stuff keeps your Nostr key in the macOS keychain and encrypts every to-do to it before it
        leaves this Mac. Use the same key on each Mac you sync.
      </p>
      <Button disabled={saving} onClick={() => send({ type: "key.create" })}>
        Create a new key
      </Button>
      <div className="flex gap-2">
        <Input
          type="password"
          placeholder="nsec1…"
          autoComplete="off"
          value={nsec}
          onChange={(e) => setNsec(e.target.value)}
          aria-label="nsec"
        />
        <Button
          variant="secondary"
          disabled={saving || !nsec}
          onClick={() => send({ type: "key.import", nsec })}
        >
          Import
        </Button>
      </div>
      {keyError && <p className="text-ui text-destructive">{keyError}</p>}
    </>
  );
}

function Choice<T extends string>(props: {
  label: string;
  values: readonly T[];
  value: T;
  onChange(value: T): void;
}) {
  return (
    <div className="flex gap-1.5" role="radiogroup" aria-label={props.label}>
      {props.values.map((v) => (
        <Button
          key={v}
          size="sm"
          role="radio"
          aria-checked={props.value === v}
          variant={props.value === v ? "default" : "secondary"}
          onClick={() => props.onChange(v)}
        >
          {v[0]!.toUpperCase() + v.slice(1)}
        </Button>
      ))}
    </div>
  );
}

function Appearance() {
  const change = useChange();
  return (
    <Choice
      label="Appearance"
      values={["system", "light", "dark"]}
      value={useTheme()}
      onChange={(theme) => change(saveSettings({ theme }))}
    />
  );
}

const LOG_COMPLETED = `you choose Log Completed (${shortcutLabel("logCompleted")})`;
const LOGBOOK = {
  immediately: "A ticked item fades out after a moment. Click it again before that to keep it.",
  daily: `Finished items stay in their lists until midnight, or until ${LOG_COMPLETED}.`,
  manually: `Finished items stay in their lists until ${LOG_COMPLETED}.`,
};

function LogbookSetting() {
  const change = useChange();
  const value = useWorld().settings?.logbook ?? "immediately";
  return (
    <>
      <Choice
        label="Move completed items to Logbook"
        values={["immediately", "daily", "manually"]}
        value={value}
        onChange={(v) => change(logItems(v))}
      />
      <p className="text-meta text-muted-foreground">{LOGBOOK[value]}</p>
    </>
  );
}

function ThemePicker() {
  const { themes, errors, dir } = useThemes();
  const change = useChange();
  const name = useWorld().settings?.themeName;
  const selected = themes.some((t) => t.name === name) ? name : DEFAULT_THEME;
  return (
    <>
      <div className="grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="Theme">
        {themes.map((t) => (
          <button
            key={t.name}
            type="button"
            role="radio"
            aria-checked={t.name === selected}
            title={t.file}
            onClick={() => change(saveSettings({ themeName: t.name }))}
            className="flex items-center gap-2 rounded-md border px-2 py-1.5 text-left text-ui hover:bg-muted aria-checked:border-primary aria-checked:bg-selected"
          >
            <span
              className="flex size-4 shrink-0 items-center justify-center rounded-full border"
              style={{ background: t.light.background ?? themes[0]!.light.background }}
            >
              <span
                className="size-2 rounded-full"
                style={{ background: t.light.primary ?? themes[0]!.light.primary }}
              />
            </span>
            <span className="truncate">{t.name}</span>
          </button>
        ))}
      </div>
      {errors.map((e) => (
        <p key={e.file} className="text-meta text-destructive">
          {e.file}: {e.error}
        </p>
      ))}
      {dir && (
        <p className="text-meta text-muted-foreground">
          Add your own by dropping a theme file into{" "}
          <button
            type="button"
            className="underline underline-offset-2 hover:text-foreground"
            onClick={() => void themesFolder.reveal(dir)}
          >
            the themes folder
          </button>
          .
        </p>
      )}
    </>
  );
}

/** This Mac's Quick Entry shortcut (meta `quickEntryShortcut`, read by `lib.rs` at launch). */
function QuickEntryShortcut() {
  const [shortcut, setShortcut] = useState<string>();
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    void invoke<string | null>("meta_get", { key: "quickEntryShortcut" }).then((v) =>
      setShortcut(v ?? "Ctrl+Space"),
    );
  }, []);
  const save = (next: string) => {
    setRecording(false);
    invoke("set_quick_entry_shortcut", { shortcut: next }).then(
      () => {
        setShortcut(next);
        setError("");
      },
      (e) => setError(String(e)),
    );
  };
  if (shortcut === undefined) return null;
  return (
    <>
      <div className="flex items-center gap-1.5">
        <Button
          size="sm"
          variant={recording ? "default" : "secondary"}
          aria-label="Quick Entry shortcut"
          onClick={() => setRecording(true)}
          onBlur={() => setRecording(false)}
          onKeyDown={(e) => {
            if (!recording) return;
            e.preventDefault();
            e.stopPropagation();
            if (e.key === "Escape") return setRecording(false);
            const next = globalCombo(e.nativeEvent);
            if (next) save(next);
          }}
          className="min-w-24"
        >
          {recording ? "Type a shortcut…" : shortcut ? comboLabel(shortcut) : "Off"}
        </Button>
        {shortcut && !recording && (
          <Button size="sm" variant="ghost" onClick={() => save("")}>
            Turn off
          </Button>
        )}
      </div>
      <p className="text-meta text-muted-foreground">
        Works from any app. To change it, click it and press keys with ⌘, ⌃ or ⌥.
      </p>
      {error && <p className="text-meta text-destructive">{error}</p>}
    </>
  );
}

export const useTheme = () => useWorld().settings?.theme ?? "system";

export function SettingsDialog({ extra }: { extra?: ReactNode }) {
  const { panel, open } = usePanel();
  return (
    <Dialog open={panel?.kind === "settings"} onOpenChange={(o) => !o && open(null)}>
      <DialogContent className="max-h-[85vh] overflow-y-auto rounded-2xl sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Settings</DialogTitle>
          <DialogDescription className="sr-only">
            Sync, import, backup, Logbook and appearance
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-5">
          {extra}
          <Section title="Quick Entry">
            <QuickEntryShortcut />
          </Section>
          <Section title="Move completed items to Logbook">
            <LogbookSetting />
          </Section>
          <Section title="Appearance">
            <Appearance />
            <ThemePicker />
          </Section>
        </div>
      </DialogContent>
    </Dialog>
  );
}
