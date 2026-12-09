import { ArrowCircleUpIcon } from "@phosphor-icons/react";
import { relaunch } from "@tauri-apps/plugin-process";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { useEffect, useState } from "react";

const EVERY_SIX_HOURS = 6 * 60 * 60 * 1000;

/** Shows when a newer release is out (checked at launch, then every six hours); a click installs it and restarts. */
export function UpdateButton() {
  const [update, setUpdate] = useState<Update | null>(null);
  const [installing, setInstalling] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const look = () => check().then(setUpdate, () => {});
    void look();
    const timer = setInterval(look, EVERY_SIX_HOURS);
    return () => clearInterval(timer);
  }, []);
  if (!update) return null;
  const install = async () => {
    setInstalling(true);
    try {
      await update.downloadAndInstall();
      await relaunch();
    } catch (e) {
      setError(String(e));
      setInstalling(false);
    }
  };
  return (
    <button
      type="button"
      disabled={installing}
      title={error || `Install stuff ${update.version} and restart`}
      onClick={() => void install()}
      className="flex items-center gap-1 rounded-md px-1.5 py-1 text-meta text-primary hover:bg-sidebar-accent disabled:opacity-60"
    >
      <ArrowCircleUpIcon weight="fill" className="size-4" />
      {installing ? "Updating…" : error ? "Update failed" : "Update"}
    </button>
  );
}
