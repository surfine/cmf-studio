// The studio window's content: one quiet bar (device, share), the product on
// its stage, the build in one line, and the configuration as strips of real
// renders (Apple Watch Studio / iPhone 12 Studio). Components read the
// controller's signals and call its methods; the only state they own is which
// category a narrow window shows, and DOM refs.
//
// One DOM for every appearance: the appearance supplies the material (kit
// tokens; Dewfall adds its own in cmf-studio.css), the container's width
// supplies the arrangement.

import type { TargetedKeyboardEvent } from "preact";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { type Controller, sharedIssueMessage, type Translate } from "../app/controller.ts";
import { type AccessoryFinish, type AccessorySpec, MODELS, type ModelSpec } from "../model/catalog.ts";
import { finishFor } from "../model/models.ts";
import { CARD_APPEARANCES } from "../share/appearances.ts";
import type { StringKey } from "../strings/index.ts";
import { openingPreset, shownPreset, type Thumb, thumbPath } from "./thumbs.ts";

interface Props {
  readonly studio: Controller;
}

type Category = "finish" | "case" | "wallet" | "parts";

/**
 * Arrow keys, Home and End move through a group and choose what they land on,
 * the way the desk's roving groups did.
 */
function rovingKeys(orientation: "vertical" | "horizontal", selector: string) {
  const previous = orientation === "vertical" ? "ArrowUp" : "ArrowLeft";
  const next = orientation === "vertical" ? "ArrowDown" : "ArrowRight";
  return (event: TargetedKeyboardEvent<HTMLElement>): void => {
    if (![previous, next, "Home", "End"].includes(event.key)) return;
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>(selector)].filter(
      (button) => !button.disabled && button.checkVisibility(),
    );
    // Only compared by identity; a non-button simply is not found.
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (index < 0) return;
    event.preventDefault();
    let target = index;
    if (event.key === previous) target = (index - 1 + buttons.length) % buttons.length;
    if (event.key === next) target = (index + 1) % buttons.length;
    if (event.key === "Home") target = 0;
    if (event.key === "End") target = buttons.length - 1;
    buttons[target]?.focus();
    buttons[target]?.click();
  };
}

/**
 * A finish, case or wallet shows on the back: picking one while the front is
 * on the stage turns the device round, as the store's studios do.
 */
function showBack(studio: Controller): void {
  if (studio.viewIsCustom.value || studio.selectedView.value !== "01-front") return;
  if (studio.views.value.some((view) => view.name === "02-back")) studio.selectView("02-back");
}

const reducedMotion = (): boolean => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Scrolls a strip (never the page) so its chosen tile sits in the middle. */
function centreChosen(strip: HTMLElement | null, smooth: boolean): void {
  const chosen = strip?.querySelector<HTMLElement>('[aria-pressed="true"]');
  if (!strip || !chosen) return;
  const left = chosen.offsetLeft - (strip.clientWidth - chosen.offsetWidth) / 2;
  strip.scrollTo({ left: Math.max(0, left), behavior: smooth && !reducedMotion() ? "smooth" : "auto" });
}

// ---- the bar --------------------------------------------------------------

function ShareIcon() {
  return (
    <svg class="cmf-icon" width="17" height="19" viewBox="0 0 20 22" aria-hidden="true">
      <path
        d="M10 14V2M5.5 6.5L10 2l4.5 4.5M4 10H3a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1"
        fill="none"
        stroke="currentColor"
        stroke-width="1.7"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}

function Chevron() {
  return (
    <svg class="cmf-icon" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
      <path
        d="M2 3.5l3 3 3-3"
        fill="none"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}

function Bar({ studio, onChooseDevice }: Props & { onChooseDevice: () => void }) {
  const t = studio.t.value;
  const spec = studio.spec.value;
  const busy = studio.busy.value;
  const ready = studio.modelReady.value;
  return (
    <header class="cmf-bar">
      <span class="cmf-bar-title">{t("cmf_studio_title")}</span>
      <button
        class="kit-button cmf-device-pill"
        type="button"
        data-cmf-model={spec.id}
        aria-haspopup="dialog"
        title={t("balloon_cmf_model")}
        disabled={busy || studio.readOnly.value}
        onClick={onChooseDevice}
      >
        <span>{t(spec.labelKey)}</span>
        <Chevron />
      </button>
      <div class="cmf-bar-end">
        <button
          class="kit-button is-default cmf-share-button"
          type="button"
          data-cmf-share
          aria-label={t("cmf_share")}
          disabled={busy || !ready}
          title={t(ready ? "balloon_cmf_share" : "balloon_cmf_needs_model")}
          onClick={() => void studio.openShare()}
        >
          <ShareIcon />
          <span class="cmf-share-word">{t("cmf_share_short")}</span>
        </button>
      </div>
    </header>
  );
}

/** The device sheet: every device as its own picture, the way a store's lineup reads. */
function DeviceSheet({ studio, open, onClose }: Props & { open: boolean; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    if (!open && element.open) element.close();
  }, [open]);
  const t = studio.t.value;
  const current = studio.spec.value.id;
  return (
    <dialog
      ref={dialog}
      class="kit-sheet cmf-device-sheet"
      aria-labelledby="cmf-device-title"
      data-cmf-device-sheet
      {...{ closedby: "any" }}
      onClose={onClose}
    >
      <header class="cmf-sheet-head">
        <h1 id="cmf-device-title">{t("cmf_choose_device")}</h1>
        <button class="kit-button cmf-text-button" type="button" onClick={onClose}>
          {t("close")}
        </button>
      </header>
      <div class="cmf-device-grid">
        {MODELS.map((model) => (
          <button
            key={model.id}
            type="button"
            class="cmf-device-card"
            data-cmf-device={model.id}
            aria-current={model.id === current ? "true" : undefined}
            autofocus={model.id === current}
            onClick={() => {
              onClose();
              studio.selectModel(model.id);
            }}
          >
            <Picture thumb={{ kind: "finish", model: model.id, preset: openingPreset(model) }} />
            <span>{t(model.labelKey)}</span>
          </button>
        ))}
      </div>
    </dialog>
  );
}

// ---- the stage ------------------------------------------------------------

function MotionControls({ studio }: Props) {
  const t = studio.t.value;
  const spec = studio.spec.value;
  const poses = spec.poses ?? [];
  const motion = spec.motion;
  if (!motion && !poses.length) return null;
  const busy = studio.busy.value;
  const ready = studio.modelReady.value;
  const percent = Math.round(studio.fold.value * 100);
  const lockedSize = busy || (studio.readOnly.value && !motion);
  // One chooser, two jobs: a size on the Pro pair and a form on the folding devices.
  return (
    <div class="cmf-motion-controls">
      {poses.length ? (
        <fieldset
          class="cmf-segmented cmf-pose"
          aria-label={t(motion ? "cmf_pose" : "cmf_size")}
          title={t("balloon_cmf_pose")}
          onKeyDown={rovingKeys("horizontal", "[data-cmf-pose]")}
        >
          {poses.map((pose) => {
            const on = pose.id === studio.pose.value;
            return (
              <button
                key={pose.id}
                type="button"
                data-cmf-pose={pose.id}
                aria-pressed={on}
                tabIndex={on ? 0 : -1}
                disabled={lockedSize}
                onClick={() => studio.selectPose(pose.id)}
              >
                {t(pose.labelKey)}
              </button>
            );
          })}
        </fieldset>
      ) : null}
      {motion ? (
        <div class="cmf-fold">
          <label class="cmf-fold-label" for="cmf-fold">
            {t("cmf_fold")}
          </label>
          <input
            id="cmf-fold"
            type="range"
            min="0"
            max="1"
            step="0.001"
            value={String(studio.fold.value)}
            disabled={busy || !ready}
            aria-valuetext={t("cmf_fold_value", { percent })}
            onPointerDown={() => studio.stopMotion()}
            onInput={(event) => {
              // Stopping playback must not overwrite the value just dragged to.
              const value = Number(event.currentTarget.value);
              studio.stopMotion();
              studio.setFold(value);
            }}
            onChange={(event) => {
              // Some touch and keyboard paths emit only `change`.
              studio.setFold(Number(event.currentTarget.value));
              void studio.saveRecipeQuietly();
            }}
          />
          <output for="cmf-fold">{percent}%</output>
          <button
            class="kit-button cmf-text-button cmf-motion-play"
            type="button"
            disabled={busy || !ready}
            onClick={() => studio.toggleMotion()}
          >
            {t(studio.motionPlaying.value ? "cmf_motion_pause" : "cmf_motion_play")}
          </button>
          {motion === "duo" ? (
            // The fold video belongs beside Play: it is the other thing Play produces.
            <button
              class="kit-button cmf-text-button cmf-duo-video"
              type="button"
              disabled={busy || !ready}
              onClick={() => void studio.exportFoldVideo()}
            >
              {t("cmf_duo_export_video")}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** How many named views stand on the strip; the rest wait one step away, behind More. */
const PRIMARY_VIEWS = 3;

/**
 * The named views as one calm strip: the first few as segments, the rest in a
 * small panel behind More (the store's studios show two or three). When a view
 * from the panel is on the stage, More takes its name. Every view keeps a
 * keyboard path: arrows along the strip, Tab to More, arrows in the panel.
 */
function ViewSwitch({ studio }: Props) {
  const t = studio.t.value;
  const selected = studio.selectedView.value;
  const custom = studio.viewIsCustom.value;
  const views = studio.views.value;
  const panelId = useId();
  const panel = useRef<HTMLFieldSetElement>(null);
  const pointerOpened = useRef(false);
  const split = views.length > PRIMARY_VIEWS + 2;
  const primary = split ? views.slice(0, PRIMARY_VIEWS) : views;
  const rest = split ? views.slice(PRIMARY_VIEWS) : [];
  const restChosen = custom ? undefined : rest.find((view) => view.name === selected);
  // The strip keeps one Tab stop: the chosen segment, or the first when the choice is elsewhere.
  const stripStop = primary.some((view) => view.name === selected) ? selected : primary[0]?.name;
  const segment = (view: (typeof views)[number], inPanel: boolean) => {
    const active = !custom && view.name === selected;
    return (
      <button
        key={view.name}
        type="button"
        data-cmf-view={view.name}
        aria-pressed={active}
        tabIndex={inPanel || view.name === stripStop ? 0 : -1}
        onClick={() => {
          studio.selectView(view.name);
          if (inPanel) panel.current?.hidePopover();
        }}
      >
        {t(view.labelKey)}
      </button>
    );
  };
  // A keyboard open enters the panel on the chosen view; a pointer open leaves focus on More.
  const enterPanel = (): void => {
    const items = [...(panel.current?.querySelectorAll<HTMLButtonElement>("[data-cmf-view]") ?? [])];
    (items.find((item) => item.getAttribute("aria-pressed") === "true") ?? items[0])?.focus();
  };
  const onToggle = (event: Event): void => {
    const open = (event as ToggleEvent).newState === "open";
    panel.current?.previousElementSibling?.setAttribute("aria-expanded", String(open));
    // The toggle event is queued: a key pressed meanwhile already moved focus, so only enter when nothing did.
    if (!open || pointerOpened.current || panel.current?.contains(document.activeElement)) return;
    enterPanel();
  };
  // Arrows move within the panel without choosing; Enter or a click chooses and closes.
  const onPanelKeys = (event: TargetedKeyboardEvent<HTMLElement>): void => {
    if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.stopPropagation();
    event.preventDefault();
    const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("[data-cmf-view]")];
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const back = event.key === "ArrowUp" || event.key === "ArrowLeft";
    let target = index < 0 ? 0 : (index + (back ? -1 : 1) + items.length) % items.length;
    if (event.key === "Home") target = 0;
    if (event.key === "End") target = items.length - 1;
    items[target]?.focus();
  };
  return (
    <div
      class="cmf-segmented cmf-view-strip"
      role="toolbar"
      aria-label={t("cmf_model_views")}
      title={t("balloon_cmf_views")}
      onKeyDown={rovingKeys("horizontal", "[data-cmf-view]")}
    >
      {primary.map((view) => segment(view, false))}
      {split ? (
        <>
          <button
            type="button"
            class={`cmf-view-more${restChosen ? " is-current" : ""}`}
            data-cmf-view-more
            aria-expanded="false"
            aria-label={restChosen ? `${t("cmf_view_more")}: ${t(restChosen.labelKey)}` : t("cmf_view_more")}
            {...({ popovertarget: panelId } as Record<string, string>)}
            onPointerDown={() => {
              pointerOpened.current = true;
            }}
            onKeyDown={(event) => {
              pointerOpened.current = false;
              if (event.key === "ArrowDown") {
                event.preventDefault();
                event.stopPropagation();
                // Open and enter in the same task, so the next key already lands inside the panel.
                if (!panel.current?.matches(":popover-open")) panel.current?.showPopover();
                enterPanel();
              }
            }}
          >
            <span>{restChosen ? t(restChosen.labelKey) : t("cmf_view_more")}</span>
            <span class="cmf-view-more-mark" aria-hidden="true" />
          </button>
          <fieldset
            id={panelId}
            ref={panel}
            class="cmf-view-panel"
            aria-label={t("cmf_view_more")}
            {...({ popover: "auto" } as Record<string, string>)}
            onToggle={onToggle}
            onKeyDown={onPanelKeys}
          >
            {rest.map((view) => segment(view, true))}
          </fieldset>
        </>
      ) : null}
    </div>
  );
}

function Stage({ studio }: Props) {
  const t = studio.t.value;
  const viewport = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (viewport.current && canvas.current) studio.attach({ viewport: viewport.current, canvas: canvas.current });
  }, [studio]);
  const refreshing = studio.refreshing.value;
  const empty = studio.emptyMessage.value;
  return (
    <section class={`cmf-stage${refreshing ? " is-refreshing" : ""}`} aria-label={t("preview")} aria-busy={refreshing}>
      <div
        class="cmf-preview-stage"
        ref={viewport}
        data-state={refreshing ? "loading" : "ready"}
        title={t("balloon_cmf_live")}
      >
        <canvas ref={canvas} tabIndex={0} aria-label={t("cmf_model_canvas")} hidden />
        {empty ? <p class="cmf-preview-empty">{empty(t)}</p> : null}
      </div>
      <div class="cmf-stage-controls">
        <MotionControls studio={studio} />
        <ViewSwitch studio={studio} />
        <p class="cmf-stage-hint">{t("cmf_stage_hint")}</p>
      </div>
    </section>
  );
}

// ---- the build in one line ------------------------------------------------

function accessoryLine(t: Translate, accessory: AccessorySpec | undefined, finishId: string): string {
  const finish = accessory?.finishes.find((entry) => entry.id === finishId);
  return accessory && finish ? `${t(accessory.labelKey)} · ${t(finish.labelKey)}` : "";
}

function finishName(studio: Controller, t: Translate): string {
  const spec = studio.spec.value;
  const preset = studio.presetId.value;
  const key = preset ? spec.presetLabelKeys[preset] : undefined;
  return key ? t(key) : t("cmf_finish_custom");
}

function Summary({ studio }: Props) {
  const t = studio.t.value;
  const spec = studio.spec.value;
  const caseLine = accessoryLine(
    t,
    studio.cases.value.find((entry) => entry.id === studio.caseId.value),
    studio.caseFinish.value,
  );
  const walletLine = accessoryLine(t, studio.wallet.value, studio.walletFinish.value);
  return (
    <header class="cmf-summary">
      <p class="cmf-eyebrow">{t(spec.labelKey)}</p>
      <h1 class="cmf-build" data-cmf-selection-summary>
        {finishName(studio, t)}
      </h1>
      {caseLine || walletLine ? (
        <p class="cmf-build-more">
          {caseLine ? <span>{caseLine}</span> : null}
          {walletLine ? <span>{walletLine}</span> : null}
        </p>
      ) : null}
    </header>
  );
}

// ---- the strips -----------------------------------------------------------

/** A real render of a choice; its swatch only when the render is missing. */
function Picture({ thumb, hex }: { thumb: Thumb; hex?: string }) {
  const [missing, setMissing] = useState(false);
  const src = thumbPath(thumb);
  // A new choice is a new file: try it before falling back again.
  useEffect(() => setMissing(false), [src]);
  return (
    <span class="cmf-tile-pic">
      {missing ? (
        <span class="cmf-tile-swatch" style={hex ? { "--cmf-swatch": hex } : undefined} />
      ) : (
        <img src={src} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setMissing(true)} />
      )}
    </span>
  );
}

interface TileOption {
  readonly key: string;
  /** What the tile says under its picture. */
  readonly label: string;
  /** The whole name, for assistive technology and the tooltip; the label when absent. */
  readonly name?: string;
  /** Consecutive options with one group sit together under its caption (a case type). */
  readonly group?: string;
  readonly thumb: Thumb | null;
  readonly hex?: string;
  readonly chosen: boolean;
  readonly attribute: Record<string, string>;
  readonly pick: () => void;
}

/** Runs of options that share a group, in order. */
function groups(options: readonly TileOption[]): [string, TileOption[]][] {
  const runs: [string, TileOption[]][] = [];
  for (const option of options) {
    const group = option.group ?? "";
    const last = runs.at(-1);
    if (last && last[0] === group) last[1].push(option);
    else runs.push([group, [option]]);
  }
  return runs;
}

/** A strip of real renders; the chosen one is pressed and, when the strip scrolls, sits in the middle. */
function Strip({
  label,
  options,
  disabled,
  title,
}: {
  label: string;
  options: readonly TileOption[];
  disabled: boolean;
  title?: string;
}) {
  const strip = useRef<HTMLFieldSetElement>(null);
  const chosen = options.find((option) => option.chosen)?.key ?? "";
  const first = useRef(true);
  useLayoutEffect(() => {
    centreChosen(strip.current, !first.current);
    first.current = false;
  }, [chosen]);
  // A strip that was hidden (a narrow window's other category) has no width until shown.
  useEffect(() => {
    const element = strip.current;
    if (!element) return;
    const observer = new ResizeObserver(() => centreChosen(element, false));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return (
    <fieldset
      ref={strip}
      class="cmf-strip"
      aria-label={label}
      title={title}
      onKeyDown={rovingKeys("horizontal", "[aria-pressed]")}
    >
      {groups(options).map(([caption, members]) => (
        <div class="cmf-strip-group" key={caption || "all"}>
          {caption ? (
            <span class="cmf-strip-caption" aria-hidden="true">
              {caption}
            </span>
          ) : null}
          <div class="cmf-strip-tiles">
            {members.map((option) => (
              <button
                key={option.key}
                type="button"
                class={`cmf-tile${option.thumb ? "" : " is-plain"}`}
                aria-pressed={option.chosen}
                aria-label={option.name ?? option.label}
                title={option.name ?? option.label}
                tabIndex={option.chosen || (!chosen && option === options[0]) ? 0 : -1}
                disabled={disabled}
                {...option.attribute}
                onClick={option.pick}
              >
                {option.thumb ? <Picture thumb={option.thumb} {...(option.hex ? { hex: option.hex } : {})} /> : null}
                <span class="cmf-tile-label">{option.label}</span>
              </button>
            ))}
          </div>
        </div>
      ))}
    </fieldset>
  );
}

function FinishStrip({ studio }: Props) {
  const t = studio.t.value;
  const spec = studio.spec.value;
  const preset = studio.presetId.value;
  const options: TileOption[] = Object.keys(spec.presets).map((id) => {
    const key = spec.presetLabelKeys[id];
    const parts = spec.presets[id] ?? {};
    return {
      key: id,
      label: key ? t(key) : id,
      thumb: { kind: "finish", model: spec.id, preset: id },
      hex: finishFor(spec, parts[spec.parts[0]?.id ?? ""]).hex,
      chosen: id === preset,
      attribute: { "data-cmf-preset": id },
      pick: () => {
        studio.applyPreset(id);
        showBack(studio);
      },
    };
  });
  // A mix of one's own has no render of its own: it is named, and opens Each Part.
  if (!preset) {
    options.unshift({
      key: "",
      label: t("cmf_finish_custom"),
      thumb: null,
      chosen: true,
      attribute: { "data-cmf-preset": "custom" },
      pick: () => {},
    });
  }
  const studioRecipes = spec.colorRecipe ? undefined : t("balloon_cmf_preset");
  return (
    <Strip
      label={t("cmf_tab_finish")}
      options={options}
      disabled={studio.busy.value || studio.readOnly.value}
      {...(studioRecipes ? { title: studioRecipes } : {})}
    />
  );
}

function accessoryThumb(spec: ModelSpec, preset: string, accessory: AccessorySpec, finish: AccessoryFinish): Thumb {
  return { kind: accessory.slot, model: spec.id, preset, accessory: accessory.id, finish: finish.id };
}

function CaseStrip({ studio }: Props) {
  const t = studio.t.value;
  const spec = studio.spec.value;
  const preset = shownPreset(spec, studio.recipe.value.parts);
  const caseId = studio.caseId.value;
  const caseFinish = studio.caseFinish.value;
  const options: TileOption[] = [
    {
      key: "none",
      label: t("cmf_case_none"),
      thumb: { kind: "finish", model: spec.id, preset },
      chosen: !caseId,
      attribute: { "data-cmf-case": "none" },
      pick: () => studio.wearCase(""),
    },
  ];
  for (const accessory of studio.cases.value) {
    for (const finish of accessory.finishes) {
      options.push({
        key: `${accessory.id}/${finish.id}`,
        label: t(finish.labelKey),
        name: `${t(accessory.labelKey)} · ${t(finish.labelKey)}`,
        group: t(accessory.labelKey),
        thumb: accessoryThumb(spec, preset, accessory, finish),
        hex: finish.hex,
        chosen: accessory.id === caseId && finish.id === caseFinish,
        attribute: { "data-cmf-case": `${accessory.id}/${finish.id}` },
        pick: () => {
          studio.wearCase(accessory.id, finish.id);
          showBack(studio);
        },
      });
    }
  }
  return <Strip label={t("cmf_case")} options={options} disabled={studio.busy.value || studio.readOnly.value} />;
}

function WalletStrip({ studio }: Props) {
  const t = studio.t.value;
  const spec = studio.spec.value;
  const wallet = studio.wallet.value;
  if (!wallet) return null;
  const preset = shownPreset(spec, studio.recipe.value.parts);
  const current = studio.walletFinish.value;
  const options: TileOption[] = [
    {
      key: "none",
      label: t("cmf_case_none"),
      thumb: { kind: "finish", model: spec.id, preset },
      chosen: !current,
      attribute: { "data-cmf-wallet": "none" },
      pick: () => studio.selectWallet(""),
    },
    ...wallet.finishes.map((finish) => ({
      key: finish.id,
      label: t(finish.labelKey),
      thumb: accessoryThumb(spec, preset, wallet, finish),
      hex: finish.hex,
      chosen: finish.id === current,
      attribute: { "data-cmf-wallet": finish.id },
      pick: () => {
        studio.selectWallet(finish.id);
        showBack(studio);
      },
    })),
  ];
  return <Strip label={t(wallet.labelKey)} options={options} disabled={studio.busy.value || studio.readOnly.value} />;
}

/** Each part on its own: a finish palette over the list of parts. The engineer's view, one level down. */
function PartsPanel({ studio }: Props) {
  const t = studio.t.value;
  const spec = studio.spec.value;
  const recipe = studio.recipe.value;
  const busy = studio.busy.value;
  const locked = busy || studio.readOnly.value;
  const selectedPart = studio.selectedPartId.value;
  const selectedColor = finishFor(spec, recipe.parts[selectedPart]).id;
  return (
    <div class="cmf-parts-panel">
      <fieldset
        class="cmf-palette"
        aria-label={t("cmf_finishes")}
        title={t("balloon_cmf_palette")}
        onKeyDown={rovingKeys("horizontal", "[data-cmf-color]")}
      >
        {spec.colors.map((color) => {
          const selected = color.id === selectedColor;
          return (
            <button
              key={color.id}
              type="button"
              class={`cmf-color-chip${selected ? " is-selected" : ""}`}
              data-cmf-color={color.id}
              aria-label={t(color.labelKey)}
              title={t(color.labelKey)}
              aria-pressed={selected}
              tabIndex={selected ? 0 : -1}
              disabled={locked}
              onClick={() => studio.paintSelected(color.id)}
            >
              <span class="cmf-color-chip-swatch" style={{ "--cmf-swatch": color.hex }} />
            </button>
          );
        })}
      </fieldset>
      <p class="cmf-hint">{t("cmf_parts_hint")}</p>
      <div
        class="cmf-parts"
        role="listbox"
        aria-label={t("cmf_parts")}
        title={t("balloon_cmf_parts")}
        onKeyDown={rovingKeys("vertical", "[data-cmf-part-row]")}
      >
        {spec.parts.map((part) => {
          const selected = part.id === selectedPart;
          const finish = finishFor(spec, recipe.parts[part.id]);
          return (
            <button
              key={part.id}
              type="button"
              role="option"
              class={`cmf-part-row${selected ? " is-selected" : ""}`}
              data-cmf-part-row={part.id}
              aria-selected={selected}
              tabIndex={selected ? 0 : -1}
              disabled={busy}
              onClick={() => studio.selectPart(part.id)}
            >
              <span class="cmf-part-label">{t(part.labelKey)}</span>
              <span class="cmf-part-current">
                <span class="cmf-part-swatch" style={{ "--cmf-swatch": finish.hex }} />
                <span>{t(finish.labelKey)}</span>
              </span>
            </button>
          );
        })}
      </div>
      <div class="cmf-row-actions">
        <button
          class="kit-button cmf-text-button"
          type="button"
          data-cmf-shuffle
          disabled={locked}
          title={t("balloon_cmf_shuffle")}
          onClick={() => studio.shuffle()}
        >
          {t("cmf_shuffle")}
        </button>
        <button
          class="kit-button cmf-text-button"
          type="button"
          data-cmf-reset
          disabled={locked}
          title={t("balloon_cmf_reset")}
          onClick={() => studio.reset()}
        >
          {t("reset")}
        </button>
      </div>
    </div>
  );
}

// ---- the configuration ----------------------------------------------------

const CATEGORY_LABEL: Record<Category, StringKey> = {
  finish: "cmf_tab_finish",
  case: "cmf_case",
  wallet: "cmf_wallet",
  parts: "cmf_tab_parts",
};

function Configuration({ studio }: Props) {
  const t = studio.t.value;
  const categories: Category[] = ["finish"];
  if (studio.cases.value.length) categories.push("case");
  if (studio.wallet.value) categories.push("wallet");
  categories.push("parts");
  const [asked, setAsked] = useState<Category>("finish");
  // A device without accessories has no Case tab to stay on.
  const shown = categories.includes(asked) ? asked : "finish";
  const panels: Record<Category, () => preact.JSX.Element | null> = {
    finish: () => <FinishStrip studio={studio} />,
    case: () => <CaseStrip studio={studio} />,
    wallet: () => <WalletStrip studio={studio} />,
    parts: () => <PartsPanel studio={studio} />,
  };
  return (
    <section class="cmf-config" aria-label={t("cmf_choices")} data-category={shown}>
      <div
        class="cmf-segmented cmf-tabs"
        role="tablist"
        aria-label={t("cmf_categories")}
        onKeyDown={rovingKeys("horizontal", '[role="tab"]')}
      >
        {categories.map((category) => (
          <button
            key={category}
            type="button"
            role="tab"
            id={`cmf-tab-${category}`}
            aria-controls={`cmf-panel-${category}`}
            aria-selected={category === shown}
            tabIndex={category === shown ? 0 : -1}
            data-cmf-tab={category}
            onClick={() => setAsked(category)}
          >
            {t(CATEGORY_LABEL[category])}
          </button>
        ))}
      </div>
      {categories.map((category) => (
        <section
          key={category}
          id={`cmf-panel-${category}`}
          class="cmf-section"
          role="tabpanel"
          aria-labelledby={`cmf-heading-${category}`}
          data-section={category}
          data-shown={category === shown}
        >
          <h2 id={`cmf-heading-${category}`}>{t(CATEGORY_LABEL[category])}</h2>
          {panels[category]()}
        </section>
      ))}
    </section>
  );
}

/** Files and the view: the quieter actions, under the choices. */
function Footer({ studio }: Props) {
  const t = studio.t.value;
  const spec = studio.spec.value;
  const busy = studio.busy.value;
  const canRender = Boolean(studio.canRender.value);
  const canExport = studio.canExport.value;
  const capability = studio.canRender.value;
  return (
    <footer class="cmf-footer">
      <div class="cmf-footer-actions">
        <button
          class="kit-button cmf-text-button"
          type="button"
          data-cmf-export-views
          disabled={busy || !canRender}
          title={canRender ? "" : t("balloon_cmf_needs_model")}
          onClick={() => void studio.exportViews()}
        >
          {t("cmf_save_photos")}
        </button>
        <button
          class="kit-button cmf-text-button"
          type="button"
          data-cmf-export
          disabled={busy || !canExport}
          title={
            spec.motion === "duo"
              ? t("balloon_cmf_duo_export_disabled")
              : t(canExport ? "balloon_cmf_export" : "balloon_cmf_needs_model")
          }
          onClick={() => void studio.exportUsdz()}
        >
          {t("cmf_get_usdz")}
        </button>
        <button
          class="kit-button cmf-text-button"
          type="button"
          data-cmf-reset-view
          disabled={busy || !canRender}
          title={t(canRender ? "balloon_cmf_reset_view" : "balloon_cmf_needs_model")}
          onClick={() => studio.resetView()}
        >
          {t("cmf_reset_view")}
        </button>
      </div>
      <p class="cmf-status">
        <span role="status" aria-live="polite" aria-atomic="true" data-cmf-status>
          {studio.status.value(t)}
        </span>
        {/* Nothing is saved while a shared outfit is on show. */}
        {studio.readOnly.value ? null : <span class="cmf-autosave">{t("cmf_autosave")}</span>}
        <span class="cmf-capabilities" data-cmf-capabilities>
          {capability === null ? "" : t(capability ? "cmf_cap_ready" : "cmf_cap_missing")}
        </span>
      </p>
    </footer>
  );
}

// ---- sharing --------------------------------------------------------------

/** A friend's outfit on show: what it is, and the two ways on (remix it, or go back to one's own). */
function SharedBar({ studio }: Props) {
  const shared = studio.shared.value;
  if (!shared) return null;
  const t = studio.t.value;
  const busy = studio.busy.value;
  const issue = sharedIssueMessage(t, shared.issues);
  return (
    <section class="cmf-shared-bar" aria-labelledby="cmf-shared-title" data-cmf-shared>
      <div class="cmf-shared-text">
        <h2 id="cmf-shared-title">{t("cmf_shared_title")}</h2>
        <p>
          {shared.confirming
            ? t("cmf_remix_confirm", { device: t(studio.spec.value.labelKey) })
            : issue || t("cmf_shared_hint")}
        </p>
      </div>
      <div class="cmf-shared-actions">
        {shared.confirming ? (
          <>
            <button
              class="kit-button cmf-text-button"
              type="button"
              disabled={busy}
              onClick={() => studio.cancelRemix()}
            >
              {t("cmf_remix_cancel")}
            </button>
            <button
              class="kit-button is-default cmf-primary-button"
              type="button"
              data-cmf-remix-replace
              disabled={busy}
              onClick={() => void studio.remix(true)}
            >
              {t("cmf_remix_replace")}
            </button>
          </>
        ) : (
          <>
            <button
              class="kit-button cmf-text-button"
              type="button"
              data-cmf-shared-back
              disabled={busy}
              onClick={() => studio.leaveShared()}
            >
              {t("cmf_shared_back")}
            </button>
            <button
              class="kit-button is-default cmf-primary-button"
              type="button"
              data-cmf-remix
              disabled={busy}
              onClick={() => void studio.remix()}
            >
              {t("cmf_remix")}
            </button>
          </>
        )}
      </div>
    </section>
  );
}

/** The share sheet: the card, the link, and the ways to send them. A modal dialog over the studio. */
function ShareSheet({ studio }: Props) {
  const sheet = studio.share.value;
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const open = sheet !== null;
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    if (!open && element.open) element.close();
  }, [open]);
  const t = studio.t.value;
  const product = t(studio.spec.value.labelKey);
  return (
    <dialog
      ref={dialog}
      class="kit-sheet cmf-share-sheet"
      aria-labelledby="cmf-share-title"
      data-cmf-share-sheet
      onClose={() => studio.closeShare()}
    >
      {sheet ? (
        <>
          <h1 id="cmf-share-title">{t("cmf_share_title")}</h1>
          <div class="cmf-share-card" aria-busy={!sheet.card && !sheet.failed}>
            {sheet.card ? (
              <img src={sheet.card.url} alt={t("cmf_card_image", { product })} data-cmf-card />
            ) : (
              <p>{sheet.failed ? studio.status.value(t) : t("cmf_card_making")}</p>
            )}
          </div>
          <label class="cmf-share-style">
            <span>{t("cmf_share_style")}</span>
            <select
              class="kit-select"
              value={sheet.appearance}
              disabled={!sheet.card && !sheet.failed}
              data-cmf-card-appearance
              onChange={(event) => void studio.chooseCardAppearance(event.currentTarget.value)}
            >
              {CARD_APPEARANCES.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {t(entry.labelKey)}
                  {entry.id === studio.deskAppearance.value ? ` ${t("cmf_share_style_desk")}` : ""}
                </option>
              ))}
            </select>
          </label>
          <label class="cmf-share-link">
            <span>{t("cmf_share_link")}</span>
            <input
              ref={field}
              class="kit-field"
              type="text"
              readOnly
              value={sheet.link}
              data-cmf-share-link
              onFocus={(event) => event.currentTarget.select()}
            />
          </label>
          <p class="cmf-share-note">{t("cmf_share_preview_note")}</p>
          <div class="cmf-share-actions">
            <button
              class="kit-button cmf-text-button"
              type="button"
              data-cmf-share-close
              onClick={() => studio.closeShare()}
            >
              {t("close")}
            </button>
            {studio.canSend ? (
              <button
                class="kit-button cmf-text-button"
                type="button"
                data-cmf-share-send
                onClick={() => void studio.send()}
              >
                {t("cmf_share_send")}
              </button>
            ) : null}
            <button
              class="kit-button cmf-text-button"
              type="button"
              data-cmf-share-save
              disabled={!sheet.card}
              onClick={() => void studio.saveCard()}
            >
              {t("cmf_share_download")}
            </button>
            <button
              class="kit-button is-default cmf-primary-button"
              type="button"
              data-cmf-share-copy
              onClick={() => void studio.copyLink(field.current)}
            >
              {t("cmf_share_copy")}
            </button>
          </div>
        </>
      ) : null}
    </dialog>
  );
}

export function App({ studio }: Props) {
  const [choosing, setChoosing] = useState(false);
  return (
    <div class={`cmf-studio${studio.readOnly.value ? " is-shared" : ""}`}>
      <Bar studio={studio} onChooseDevice={() => setChoosing(true)} />
      <main class="cmf-layout">
        <Stage studio={studio} />
        <div class="cmf-side">
          <SharedBar studio={studio} />
          <Summary studio={studio} />
          <Configuration studio={studio} />
          <Footer studio={studio} />
        </div>
      </main>
      <DeviceSheet studio={studio} open={choosing} onClose={() => setChoosing(false)} />
      <ShareSheet studio={studio} />
    </div>
  );
}
