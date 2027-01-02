import { useEffect, useState } from "react";
import { getString } from "../../lib/i18n/index";
import { SETTINGS } from "../../lib/settings/schema";
import { useBoolPref, usePreference } from "../../lib/usePreference";
import { SettingsGroup } from "../settings/SettingsGroup";
import { ToggleSwitch } from "../ui/ToggleSwitch";
import {
  VOICE_MODELS,
  voiceAvailable,
  voiceErrorText,
  voiceModelDownload,
  voiceModelDownloadCancel,
} from "../../lib/voice";
import {
  ensureVoiceSubscriptions,
  refreshVoiceModelStatus,
  useVoiceStore,
} from "../../store/useVoiceStore";
import { useUiStore } from "../../store/useUiStore";

function VoiceToggleRow({
  titleKey,
  descriptionKey,
  setting,
}: {
  titleKey: "voice_enable_title" | "voice_pause_title";
  descriptionKey: "voice_enable_description" | "voice_pause_description";
  setting: typeof SETTINGS.VOICE_ENABLED | typeof SETTINGS.VOICE_PAUSE_PLAYBACK;
}) {
  const [enabled, setEnabled] = useBoolPref(setting);
  return (
    <div
      className="flex items-center justify-between gap-4 px-4 py-3"
      data-tooltip-detail={getString(descriptionKey)}
    >
      <span>
        <span className="block text-sm font-semibold text-on-surface">
          {getString(titleKey)}
        </span>
        <span className="block text-xs text-on-surface-variant">
          {getString(descriptionKey)}
        </span>
      </span>
      <ToggleSwitch checked={enabled} onChange={setEnabled} label={getString(titleKey)} />
    </div>
  );
}

function VoiceModelRow() {
  const [model, setModel] = usePreference(SETTINGS.VOICE_MODEL);
  const status = useVoiceStore((state) => state.statusByModel[model]);
  const progress = useVoiceStore((state) => state.progressByModel[model]);

  useEffect(() => {
    ensureVoiceSubscriptions();
    void refreshVoiceModelStatus(model);
  }, [model]);

  const downloading = progress?.state === "downloading" || status?.state === "downloading";
  const received = progress?.state === "downloading" ? progress.received : (status?.received ?? 0);
  const total = progress?.state === "downloading" ? progress.total : (status?.total ?? 0);
  const percent = total > 0 ? Math.floor((received / total) * 100) : 0;

  const download = async () => {
    try {
      await voiceModelDownload(model);
    } catch (error) {
      useUiStore.getState().showToast({
        message: getString("voice_error", voiceErrorText(error)),
        variant: "error",
        durationMs: 8000,
      });
    }
    void refreshVoiceModelStatus(model);
  };

  return (
    <div className="px-4 py-3" data-tooltip-detail={getString("voice_model_description")}>
      <label
        htmlFor="voice-model"
        className="block text-sm font-semibold text-on-surface"
      >
        {getString("voice_model_title")}
      </label>
      <p className="mt-0.5 text-xs text-on-surface-variant">
        {getString("voice_model_description")}
      </p>
      <select
        id="voice-model"
        value={model}
        onChange={(event) => setModel(event.target.value)}
        className="mt-2 h-10 w-full rounded-lg border-2 border-outline-variant bg-surface-container-high px-3 text-sm text-on-surface focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
      >
        {VOICE_MODELS.map((info) => (
          <option key={info.id} value={info.id}>
            {getString(info.id === "base.en-q5_1" ? "voice_model_base" : "voice_model_tiny")}
          </option>
        ))}
      </select>
      <div className="mt-2 flex items-center gap-3">
        <span className="text-xs text-on-surface-variant" role="status">
          {status?.state === "ready"
            ? getString("voice_model_status_ready")
            : downloading
              ? getString("voice_downloading", percent)
              : getString("voice_model_status_absent")}
        </span>
        {status?.state !== "ready" &&
          (downloading ? (
            <button
              type="button"
              onClick={() => void voiceModelDownloadCancel().catch(() => undefined)}
              className="rounded-full border border-outline-soft px-3 py-1 text-xs font-semibold text-on-surface hover:bg-surface-container-high"
            >
              {getString("voice_cancel")}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void download()}
              className="rounded-full border border-outline-soft px-3 py-1 text-xs font-semibold text-on-surface hover:bg-surface-container-high"
            >
              {getString("voice_model_download")}
            </button>
          ))}
      </div>
      {downloading && (
        <div
          aria-hidden="true"
          className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-surface-container-highest"
        >
          <div className="h-full bg-primary" style={{ width: `${percent}%` }} />
        </div>
      )}
    </div>
  );
}

/**
 * Voice search settings, beside the Sensory Suite in Appearance: the on/off
 * switch (real and instant — the button is simply gone when off), the
 * pause-while-listening choice, and this device's speech model with its
 * one-time download. Renders nothing on builds that cannot listen.
 */
export function VoiceSettings() {
  const [available, setAvailable] = useState<boolean | null>(null);

  useEffect(() => {
    let live = true;
    void voiceAvailable().then((value) => {
      if (live) setAvailable(value);
    });
    return () => {
      live = false;
    };
  }, []);

  if (available !== true) return null;

  return (
    <SettingsGroup title={getString("voice_title")}>
      <VoiceToggleRow
        titleKey="voice_enable_title"
        descriptionKey="voice_enable_description"
        setting={SETTINGS.VOICE_ENABLED}
      />
      <VoiceToggleRow
        titleKey="voice_pause_title"
        descriptionKey="voice_pause_description"
        setting={SETTINGS.VOICE_PAUSE_PLAYBACK}
      />
      <VoiceModelRow />
    </SettingsGroup>
  );
}
