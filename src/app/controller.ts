// The studio's state and every action on it. The UI reads the signals and
// calls the methods; the renderer (three.js or the Duo's own viewer) is
// driven from here and never from a component.

import { batch, computed, signal } from "@preact/signals";
import {
  type BridgeClient,
  exportFile,
  launchOutfit,
  readState,
  requestCapabilities,
  requestServerExport,
  writeState,
} from "../bridge/bridge.ts";
import type { Launch, MenuState, SuspendCause } from "../bridge/types.ts";
import { dataUrlToPngBlob, foldVideoFileName, PNG_MIME, viewFileName, WEBM_MIME } from "../export/files.ts";
import { mergeAccessoryUsdz, repackageUsdz, USDZ_MIME } from "../export/usdz.ts";
import type { AccessorySlot, AccessorySpec, CameraView, ModelSpec } from "../model/catalog.ts";
import {
  accessoriesFor,
  accessorySpec,
  activePose,
  assetUrlFor,
  defaultViewFor,
  finishFor,
  firstPart,
  isCameraView,
  modelSpec,
  poseSpec,
  type StudioView,
  viewsFor,
} from "../model/models.ts";
import {
  decodeOutfit,
  encodeOutfit,
  type OutfitIssue,
  outfitFromSearch,
  outfitLink,
  sameOutfit,
  shortOutfitLink,
} from "../model/outfit.ts";
import {
  defaultRecipe,
  EMPTY_STORE,
  exportRecipe,
  forget,
  matchingPresetId,
  type Recipe,
  type RecipeStore,
  readStore,
  recipeInPose,
  restoreRecipe,
  saveIn,
  serviceRecipe,
  shuffleParts,
  usdzFileName,
  withAccessory,
} from "../model/recipe.ts";
import { clampProgress, easeProgress, foldForPose, neoEaseProgress, poseForFold } from "../motion/hinge.ts";
import { AbortedError, DuoViewer } from "../render/duo.ts";
import type { Studio } from "../render/studio.ts";
import { type CardAppearanceId, cardAppearanceId, DEFAULT_CARD_APPEARANCE } from "../share/appearance-ids.ts";
import { loadCardArt } from "../share/appearances.ts";
import { cardBlob, croppedStill, drawCard } from "../share/card.ts";
import { cardText } from "../share/text.ts";
import { type Language, type StringKey, translate } from "../strings/index.ts";

/** The view a visit opens on, as the desk window did. */
const OPENING_VIEW = "02-back";
/** The bridge state key the recipes live under. */
export const STORE_KEY = "recipes";
// A hung probe must not leave the preview loading forever: after the timeout
// the feature degrades to unavailable like any other fetch failure.
const CAPABILITIES_TIMEOUT_MS = 8000;

export type Translate = (key: StringKey, values?: Record<string, string | number>) => string;
/** A status line, rendered in whatever language is current when it is shown. */
export type Message = (t: Translate) => string;

const say =
  (key: StringKey, detail = ""): Message =>
  (t) =>
    detail ? `${t(key)} ${detail}` : t(key);

/** "Model update failed" with the reason, without doubling a reason that already says so. */
export function modelFailureMessage(t: Translate, error: unknown): string {
  const prefix = t("cmf_model_failed").trim();
  const base = prefix.replace(/[:：]\s*$/, "");
  const detail = String(error instanceof Error ? error.message : "").trim();
  if (!detail || detail === base || detail === prefix) return `${base}${/[.!。！？]$/.test(base) ? "" : "。"}`;
  if (detail.toLocaleLowerCase().startsWith(base.toLocaleLowerCase())) return detail;
  return `${prefix} ${detail}`;
}

const reducedMotion = (): boolean => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isAbort(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

/** The menu actions this window answers, in manifest order. */
export const MENU_ACTIONS = [
  "cmf-save-recipe",
  "cmf-export-usdz",
  "cmf-share",
  "cmf-shuffle",
  "cmf-reset",
  "cmf-reset-view",
  "cmf-view-front",
  "cmf-view-back",
  "cmf-view-side",
] as const;
export type MenuAction = (typeof MENU_ACTIONS)[number];

const MENU_VIEWS: Partial<Record<MenuAction, string>> = {
  "cmf-view-front": "01-front",
  "cmf-view-back": "02-back",
  "cmf-view-side": "05-buttons-side",
};

/** A friend's outfit, opened from a link: shown read-only until it is remixed or left. */
export interface SharedOutfit {
  readonly issues: readonly OutfitIssue[];
  /** Remix would replace a different outfit the visitor saved for this device: asking first. */
  readonly confirming: boolean;
}

/** The share sheet: the link at once, the card once it is drawn. */
export interface ShareSheet {
  readonly link: string;
  readonly card: { readonly url: string; readonly blob: Blob } | null;
  readonly failed: boolean;
  /** The desk appearance the card is dressed in: the desk's own at first, any of the twelve after a pick. */
  readonly appearance: CardAppearanceId;
}

/** What a shared link that did not open as made says, in the visitor's language. */
export function sharedIssueMessage(t: Translate, issues: readonly OutfitIssue[]): string {
  if (issues.includes("version")) return t("cmf_shared_issue_version");
  if (issues.includes("damaged")) return t("cmf_shared_issue_damaged");
  if (issues.includes("model")) return t("cmf_shared_issue_model");
  const keys: Partial<Record<OutfitIssue, StringKey>> = {
    pose: "cmf_issue_pose",
    view: "cmf_issue_view",
    parts: "cmf_issue_parts",
    accessories: "cmf_issue_accessories",
  };
  const what = issues.flatMap((issue) => (keys[issue] ? [t(keys[issue])] : []));
  return what.length ? t("cmf_shared_issue_partial", { what: what.join(t("cmf_list_separator")) }) : "";
}

/** The views a card is drawn from: the back, where the outfit reads, and the front beside it. */
const CARD_VIEWS: readonly (readonly [string, string])[] = [
  ["02-back", "01-front"],
  ["04-hero-back", "03-hero-open"],
];

export interface Surface {
  readonly viewport: HTMLElement;
  readonly canvas: HTMLCanvasElement;
}

export class Controller {
  readonly language = signal<Language>("en");
  readonly recipe = signal<Recipe>(defaultRecipe());
  readonly selectedPartId = signal("");
  readonly selectedView = signal("");
  readonly viewIsCustom = signal(false);
  readonly busy = signal(false);
  readonly status = signal<Message>(say("cmf_ready"));
  /** null until the first probe answers. */
  readonly canRender = signal<boolean | null>(null);
  readonly canExport = signal(false);
  readonly refreshing = signal(false);
  readonly motionPlaying = signal(false);
  /** The renderer shows the recipe's device (three.js) or the Duo's viewer is up. */
  readonly modelReady = signal(false);
  /** Text over the empty preview; null once a model is shown. */
  readonly emptyMessage = signal<Message | null>(say("cmf_model_loading"));

  readonly spec = computed<ModelSpec>(() => modelSpec(this.recipe.value.model));
  readonly pose = computed(() => activePose(this.spec.value, this.recipe.value.pose));
  readonly views = computed<readonly StudioView[]>(() => viewsFor(this.spec.value, this.pose.value));
  readonly presetId = computed(() => matchingPresetId(this.spec.value, this.recipe.value.parts));
  readonly fold = computed(() => clampProgress(this.recipe.value.fold));
  /** Cases and wallets that fit the shown device. */
  readonly accessories = computed<readonly AccessorySpec[]>(() => accessoriesFor(this.spec.value.id));
  /** The case types on offer, in chooser order. */
  readonly cases = computed(() => this.accessories.value.filter((entry) => entry.slot === "case"));
  /** The wallet on offer, if one fits. */
  readonly wallet = computed(() => this.accessories.value.find((entry) => entry.slot === "wallet"));
  /** The case on, or "" when the device is bare. */
  readonly caseId = computed(() => this.recipe.value.accessories?.case?.id ?? "");
  /** The case's finish, or "" when the device is bare. */
  readonly caseFinish = computed(() => this.recipe.value.accessories?.case?.finish ?? "");
  /** The wallet's finish, or "" when there is none on the back. */
  readonly walletFinish = computed(() => this.recipe.value.accessories?.wallet?.finish ?? "");
  /** A friend's outfit is on show; null for the visitor's own. */
  readonly shared = signal<SharedOutfit | null>(null);
  /** Edits are off while a shared outfit is shown: it is not the visitor's to change until remixed. */
  readonly readOnly = computed(() => this.shared.value !== null);
  readonly share = signal<ShareSheet | null>(null);
  /** The appearance the desk shows this window in (the bridge's welcome, then appearance.changed). */
  readonly deskAppearance = signal<CardAppearanceId>(DEFAULT_CARD_APPEARANCE);
  readonly t = computed<Translate>(() => {
    const language = this.language.value;
    return (key, values) => translate(language, key, values);
  });

  readonly #client: BridgeClient;
  #store: RecipeStore = EMPTY_STORE;
  #surface: Surface | null = null;
  #studio: Studio | null = null;
  #studioPromise: Promise<Studio> | null = null;
  #duo: DuoViewer | null = null;
  #requestId = 0;
  #abort: AbortController | null = null;
  #activeKey = "";
  #pendingSwitch = false;
  #motionFrame = 0;
  #suspended = false;
  #onMenuChange: (state: MenuState) => void = () => {};
  #started = false;
  /** Bumped by every open and close of the share sheet, so a late short link lands only where it was asked for. */
  #shareCount = 0;
  /** The open sheet's stills, kept so another appearance redraws the card without turning the device again. */
  #cardShots: { readonly hero: CanvasImageSource; readonly second?: CanvasImageSource } | null = null;
  /** Counts card draws: a short link answers only for the card it was asked for. */
  #cardDraws = 0;
  #earlyLaunch = "";

  constructor(client: BridgeClient) {
    this.#client = client;
    this.language.value = client.welcome.language;
    this.deskAppearance.value = cardAppearanceId(client.welcome.appearance?.id);
  }

  /** Reads the stored recipes and probes what the host can do. */
  async start(): Promise<void> {
    this.#store = readStore(await readState(this.#client, STORE_KEY));
    // A desk link hands the outfit over in the welcome; the app's own page has it in its query.
    this.#started = true;
    const code =
      this.#earlyLaunch ||
      launchOutfit(this.#client.welcome.launch) ||
      (this.#client.standalone ? outfitFromSearch(window.location.search) : "");
    if (code) {
      this.#openShared(code);
      this.#menuChanged();
      await this.#refreshCapabilities();
      return;
    }
    const recipe = restoreRecipe(this.#store);
    batch(() => {
      this.recipe.value = recipe;
      this.selectedPartId.value = firstPart(modelSpec(recipe.model)).id;
      // A visit opens on the back, where the finish reads, when the device has
      // that view; a switch or reset takes the device's own default instead.
      this.selectedView.value = this.views.value.some((view) => view.name === OPENING_VIEW)
        ? OPENING_VIEW
        : defaultViewFor(this.spec.value, this.pose.value);
    });
    this.#menuChanged();
    await this.#refreshCapabilities();
  }

  set onMenuChange(listener: (state: MenuState) => void) {
    this.#onMenuChange = listener;
    this.#menuChanged();
  }

  /** The preview's DOM, once the UI has rendered it. */
  attach(surface: Surface): void {
    this.#surface = surface;
    if (this.canRender.value) this.#scheduleRender();
  }

  // ---- shared outfits --------------------------------------------------------

  /** A link that arrives while the window is open (the desk's launch.changed). */
  openLaunch(launch: Launch | null): void {
    const code = launchOutfit(launch);
    if (!code) return;
    // Before the saved recipes are read, start() opens it instead: it would otherwise put the visitor's own back.
    if (this.#started) this.#openShared(code);
    else this.#earlyLaunch = code;
  }

  #openShared(code: string): void {
    const opened = decodeOutfit(code);
    this.#show(opened.recipe, opened.view, () => {
      this.shared.value = { issues: opened.issues, confirming: false };
    });
    const issue = sharedIssueMessage(this.t.value, opened.issues);
    this.status.value = issue ? (t) => sharedIssueMessage(t, opened.issues) : say("cmf_shared_opened");
  }

  /** Shows a recipe on a named view, rebuilding when it is another device or pose. */
  #show(recipe: Recipe, view: string, alongside: () => void = () => {}): void {
    this.stopMotion();
    const shown = this.recipe.value;
    const rebuild = shown.model !== recipe.model || (!modelSpec(recipe.model).motion && shown.pose !== recipe.pose);
    if (rebuild) this.#disposeDuo();
    batch(() => {
      this.#setRecipe(recipe);
      alongside();
      this.selectedPartId.value = firstPart(this.spec.value).id;
      this.selectedView.value = this.views.value.some((entry) => entry.name === view)
        ? view
        : defaultViewFor(this.spec.value, this.pose.value);
      this.viewIsCustom.value = false;
      if (rebuild) this.modelReady.value = false;
    });
    if (rebuild) {
      this.#pendingSwitch = true;
      void this.#refreshCapabilities();
      return;
    }
    this.#updateModel();
    if (this.spec.value.motion) this.setFold(this.fold.value);
    this.#applyView(this.selectedView.value, true);
  }

  /**
   * Makes the shared outfit the visitor's own for this device. When they had
   * saved a different one for it, the first call only asks (confirming); the
   * second, with `replace`, goes ahead.
   */
  async remix(replace = false): Promise<void> {
    const shared = this.shared.value;
    if (!shared || this.busy.value) return;
    const recipe = this.recipe.value;
    const theirs = this.#store.recipes[recipe.model];
    const differs = theirs !== undefined && !sameOutfit(restoreRecipe(this.#store, recipe.model), recipe);
    if (differs && !replace) {
      this.shared.value = { ...shared, confirming: true };
      return;
    }
    batch(() => {
      this.shared.value = null;
      this.status.value = say("cmf_remix_done");
    });
    await this.#save();
    this.#menuChanged();
  }

  cancelRemix(): void {
    const shared = this.shared.value;
    if (shared?.confirming) this.shared.value = { ...shared, confirming: false };
  }

  /** Leaves the shared outfit for the visitor's own, untouched. */
  leaveShared(): void {
    if (!this.shared.value || this.busy.value) return;
    const recipe = restoreRecipe(this.#store);
    const view = defaultViewFor(modelSpec(recipe.model), activePose(modelSpec(recipe.model), recipe.pose));
    this.#show(recipe, view, () => {
      this.shared.value = null;
    });
    this.status.value = say("cmf_model_switched");
    this.#menuChanged();
  }

  // ---- sharing --------------------------------------------------------------

  /** The link to this outfit on the current view. */
  shareLink(): string {
    const code = encodeOutfit({ recipe: this.recipe.value, view: this.selectedView.value });
    return outfitLink(code, {
      origin: window.location.origin,
      pathname: window.location.pathname,
      inDesk: !this.#client.standalone,
    });
  }

  /**
   * Opens the share sheet with the long link, draws the card from the live
   * studio, then asks the desk's share service for a short link that carries
   * the card as its preview. A service that is absent, slow or refusing leaves
   * the long link in place, and nothing is said: the long link is complete.
   */
  async openShare(): Promise<void> {
    if (this.busy.value || !this.modelReady.value) return;
    this.closeShare();
    const opened = this.#shareCount;
    const sheet: ShareSheet = {
      link: this.shareLink(),
      card: null,
      failed: false,
      appearance: this.deskAppearance.value,
    };
    this.share.value = sheet;
    this.#setBusy(true, say("cmf_card_making"));
    try {
      this.#cardShots = await this.#cardStills();
    } catch (error) {
      if (this.share.value === sheet) this.share.value = { ...sheet, failed: true };
      this.status.value = say("cmf_card_failed", errorText(error));
      return;
    } finally {
      this.#setBusy(false);
    }
    if (opened === this.#shareCount) await this.#dressCard(opened);
  }

  /** Dresses the card in another of the desk's appearances; the short link follows the new card. */
  async chooseCardAppearance(id: string): Promise<void> {
    const sheet = this.share.value;
    const appearance = cardAppearanceId(id);
    if (!sheet || sheet.appearance === appearance || !this.#cardShots) return;
    // The short link carried the old card as its preview: the long link stands in until the new one arrives.
    this.share.value = { ...sheet, appearance, link: this.shareLink() };
    await this.#dressCard(this.#shareCount);
  }

  /**
   * Draws the card in the sheet's appearance, then asks the desk's share
   * service for a short link that carries it as the preview. A service that is
   * absent, slow or refusing leaves the long link in place, and nothing is
   * said: the long link is complete.
   */
  async #dressCard(opened: number): Promise<void> {
    const shots = this.#cardShots;
    const sheet = this.share.value;
    if (!shots || !sheet) return;
    const draw = ++this.#cardDraws;
    const { appearance } = sheet;
    let blob: Blob;
    try {
      const art = await loadCardArt(appearance);
      const canvas = document.createElement("canvas");
      drawCard(canvas, { ...shots, text: cardText(this.t.value, this.spec.value, this.recipe.value), appearance, art });
      blob = await cardBlob(canvas);
    } catch (error) {
      if (draw === this.#cardDraws && this.share.value) this.share.value = { ...this.share.value, failed: true };
      this.status.value = say("cmf_card_failed", errorText(error));
      return;
    }
    const current = this.share.value;
    if (draw !== this.#cardDraws || opened !== this.#shareCount || !current) return;
    if (current.card) URL.revokeObjectURL(current.card.url);
    this.share.value = { ...current, card: { url: URL.createObjectURL(blob), blob }, failed: false };
    this.status.value = say("cmf_ready");
    if (this.#client.standalone) return;
    const code = encodeOutfit({ recipe: this.recipe.value, view: this.selectedView.value });
    const short = await shortOutfitLink(window.location.origin, code, this.language.value, blob, appearance);
    const now = this.share.value;
    // Only into the sheet and the card this call made; a newer pick or a reopened sheet keeps its own link.
    if (short && now && draw === this.#cardDraws && opened === this.#shareCount)
      this.share.value = { ...now, link: short };
  }

  closeShare(): void {
    this.#shareCount += 1;
    this.#cardShots = null;
    const card = this.share.value?.card;
    if (card) URL.revokeObjectURL(card.url);
    this.share.value = null;
  }

  /** The card's stills: the back where the outfit reads, and the front beside it. */
  async #cardStills(): Promise<{ hero: CanvasImageSource; second?: CanvasImageSource }> {
    const spec = this.spec.value;
    const shots: CanvasImageSource[] = [];
    if (spec.renderer === "lotus") {
      const duo = this.#duo;
      if (!duo?.ready) throw new Error(this.t.value("cmf_export_views_unavailable"));
      shots.push(await croppedStill(await createImageBitmap(await duo.snapshot())));
    } else {
      const studio = this.#studio;
      if (!studio?.hasModel) throw new Error(this.t.value("cmf_export_views_unavailable"));
      const cameras = this.views.value.filter(isCameraView);
      const pair = CARD_VIEWS.find(([back]) => cameras.some((view) => view.name === back)) ?? [cameras[0]?.name ?? ""];
      const wanted = pair.flatMap((name) => cameras.filter((view) => view.name === name));
      try {
        const stills = await studio.stills(wanted);
        for (const [, dataUrl] of stills) shots.push(await croppedStill(dataUrl));
      } finally {
        this.#applyView(this.selectedView.value, false);
      }
    }
    const [hero, second] = shots;
    if (!hero) throw new Error(this.t.value("cmf_export_views_unavailable"));
    return second ? { hero, second } : { hero };
  }

  /** Copies the link: the async clipboard, else the selected field's copy command. */
  async copyLink(field?: HTMLInputElement | null): Promise<boolean> {
    const link = this.share.value?.link;
    if (!link) return false;
    let copied = false;
    try {
      await navigator.clipboard.writeText(link);
      copied = true;
    } catch {
      if (field) {
        field.select();
        copied = document.execCommand("copy");
      }
    }
    this.status.value = say(copied ? "cmf_share_copied" : "cmf_share_copy_failed");
    return copied;
  }

  async saveCard(): Promise<void> {
    const card = this.share.value?.card;
    if (!card) return;
    const saved = await exportFile(
      this.#client,
      `${this.recipe.value.name || "cmf-studio"}-outfit.png`,
      PNG_MIME,
      card.blob,
    );
    this.status.value = say(saved ? "cmf_share_card_saved" : "cmf_export_download_failed");
  }

  /** Whether this browser has a system share sheet (phones, Safari). */
  get canSend(): boolean {
    return typeof navigator.share === "function";
  }

  /** The system share sheet with the card and the link; the link alone where files cannot go. */
  async send(): Promise<void> {
    const sheet = this.share.value;
    if (!sheet || !this.canSend) return;
    const title = cardText(this.t.value, this.spec.value, this.recipe.value);
    const text = `${title.product} · ${title.finish}`;
    const file = sheet.card
      ? new File([sheet.card.blob], `${this.recipe.value.name || "cmf-studio"}-outfit.png`, { type: PNG_MIME })
      : null;
    const withFile = file && navigator.canShare?.({ files: [file] }) ? { files: [file] } : {};
    try {
      await navigator.share({ title: title.title, text, url: sheet.link, ...withFile });
    } catch (error) {
      if (!isAbort(error)) this.status.value = say("cmf_share_copy_failed");
    }
  }

  // ---- recipe ---------------------------------------------------------------

  #setRecipe(recipe: Recipe): void {
    this.recipe.value = recipe;
    this.#menuChanged();
  }

  async #save(): Promise<boolean> {
    // A shared outfit is never written over the visitor's own until it is remixed.
    if (this.shared.value) return true;
    this.#store = saveIn(this.#store, this.recipe.value);
    return writeState(this.#client, STORE_KEY, this.#store);
  }

  async saveRecipe(): Promise<void> {
    const saved = await this.#save();
    this.status.value = say(saved ? "cmf_recipe_saved" : "cmf_export_download_failed");
  }

  /** Saves without a status line: every edit autosaves this way. */
  async saveRecipeQuietly(): Promise<void> {
    await this.#save();
  }

  selectPart(partId: string): void {
    if (this.spec.value.parts.some((part) => part.id === partId)) this.selectedPartId.value = partId;
  }

  paintSelected(colorId: string): void {
    if (this.busy.value || this.readOnly.value || !this.spec.value.colors.some((color) => color.id === colorId)) return;
    const recipe = this.recipe.value;
    this.#setRecipe({ ...recipe, parts: { ...recipe.parts, [this.selectedPartId.value]: colorId } });
    void this.#save();
    this.#updateModel();
  }

  /**
   * Puts a case type on, or takes the case off with "". A new type keeps the
   * colour when it has one of the same name, else opens in its first colour
   * (iPhone 12 Studio picks for you, then you change it).
   */
  selectCaseType(accessoryId: string): void {
    if (!accessoryId) {
      this.#setAccessory("case", null);
      return;
    }
    const accessory = this.cases.value.find((entry) => entry.id === accessoryId);
    if (!accessory) return;
    const keep = accessory.finishes.find((entry) => entry.id === this.caseFinish.value);
    this.#setAccessory("case", accessory, (keep ?? accessory.finishes[0])?.id);
  }

  /** Changes the colour of the case on (the first case type when the device is bare). */
  selectCase(finishId: string): void {
    const accessory = this.cases.value.find((entry) => entry.id === this.caseId.value) ?? this.cases.value[0];
    if (!finishId) this.#setAccessory("case", null);
    else if (accessory) this.#setAccessory("case", accessory, finishId);
  }

  /** Puts one case on in one colour (a strip tile names both), or takes the case off with "". */
  wearCase(accessoryId: string, finishId = ""): void {
    if (!accessoryId) {
      this.#setAccessory("case", null);
      return;
    }
    const accessory = this.cases.value.find((entry) => entry.id === accessoryId);
    if (accessory) this.#setAccessory("case", accessory, finishId);
  }

  /** Snaps the wallet on in a colour, or takes it off with "". It sits on the case, or on the bare back. */
  selectWallet(finishId: string): void {
    this.#setAccessory("wallet", finishId ? this.wallet.value : null, finishId);
  }

  #setAccessory(slot: AccessorySlot, accessory: AccessorySpec | null | undefined, finishId = ""): void {
    if (this.busy.value || this.readOnly.value) return;
    const finish = accessory?.finishes.find((entry) => entry.id === finishId);
    if (accessory !== null && !(accessory && finish)) return;
    this.#setRecipe(
      withAccessory(this.recipe.value, slot, accessory && finish ? { id: accessory.id, finish: finish.id } : null),
    );
    void this.#save();
    void this.#syncAccessories();
    const on = slot === "case" ? "cmf_case_on" : "cmf_wallet_on";
    this.status.value =
      accessory && finish
        ? (t) => t(on, { name: `${t(accessory.labelKey)} · ${t(finish.labelKey)}` })
        : say(slot === "case" ? "cmf_case_off" : "cmf_wallet_off");
  }

  /** Makes the studio show the recipe's case and wallet; the wallet rides on the case's back. */
  async #syncAccessories(): Promise<void> {
    const studio = this.#studio;
    if (!studio?.hasModel || this.spec.value.renderer === "lotus") return;
    const chosen = (slot: AccessorySlot) => {
      const choice = this.recipe.value.accessories?.[slot];
      const accessory = choice ? accessorySpec(choice.id) : undefined;
      const finish = accessory?.finishes.find((entry) => entry.id === choice?.finish);
      return accessory && finish ? { accessory, finish } : null;
    };
    const kase = chosen("case");
    const wallet = chosen("wallet");
    const lift = kase?.accessory.backLift ?? 0;
    const want = (pick: typeof kase, at: number) => (pick ? `${pick.accessory.id}/${pick.finish.id}@${at}` : "");
    await Promise.all([
      want(kase, 0) === studio.accessoryKey("case")
        ? true
        : studio.setAccessory("case", kase?.accessory ?? null, kase?.finish ?? null),
      want(wallet, lift) === studio.accessoryKey("wallet")
        ? true
        : studio.setAccessory("wallet", wallet?.accessory ?? null, wallet?.finish ?? null, lift),
    ]);
  }

  applyPreset(presetId: string): void {
    const preset = this.spec.value.presets[presetId];
    if (!preset || this.readOnly.value) return;
    const recipe = this.recipe.value;
    this.#setRecipe({ ...recipe, parts: { ...recipe.parts, ...preset } });
    void this.#save();
    this.#updateModel();
    this.status.value = say("cmf_preset_applied");
  }

  shuffle(): void {
    if (this.readOnly.value) return;
    const recipe = this.recipe.value;
    this.#setRecipe({ ...recipe, parts: shuffleParts(this.spec.value, recipe.parts, Math.random) });
    void this.#save();
    this.#updateModel();
    this.status.value = say("cmf_shuffle_done");
  }

  reset(): void {
    if (this.readOnly.value) return;
    this.stopMotion();
    const recipe = this.recipe.value;
    this.#store = forget(this.#store, recipe.model);
    void writeState(this.#client, STORE_KEY, this.#store);
    batch(() => {
      this.#setRecipe(defaultRecipe(recipe.model, this.pose.value));
      this.selectedView.value = defaultViewFor(this.spec.value, this.pose.value);
      this.selectedPartId.value = firstPart(this.spec.value).id;
      this.viewIsCustom.value = false;
    });
    this.#updateModel();
    if (this.spec.value.motion === "neo") this.setFold(this.fold.value);
    this.status.value = say("cmf_reset_done");
  }

  selectModel(modelId: string): void {
    const spec = modelSpec(modelId);
    if (spec.id === this.recipe.value.model || this.readOnly.value) return;
    this.stopMotion();
    this.#disposeDuo();
    batch(() => {
      this.#setRecipe(restoreRecipe(this.#store, spec.id));
      this.selectedPartId.value = firstPart(spec).id;
      this.selectedView.value = defaultViewFor(spec, this.pose.value);
      this.viewIsCustom.value = false;
      this.modelReady.value = false;
    });
    void this.#save();
    // A different device is different geometry: rebuild, do not recolour.
    this.#pendingSwitch = true;
    this.status.value = say("cmf_model_switched");
    void this.#refreshCapabilities();
  }

  selectPose(poseId: string): void {
    const spec = this.spec.value;
    // The folding devices' forms are a fold, which a visitor may play with; a size is the outfit's own.
    if (this.readOnly.value && !spec.motion) return;
    if (spec.motion) {
      if (poseSpec(spec, poseId)?.id === poseId) this.animateFold(foldForPose(poseId, spec.motion));
      return;
    }
    if (poseSpec(spec, poseId)?.id !== poseId || poseId === this.pose.value) return;
    batch(() => {
      this.#setRecipe(recipeInPose(this.#store, spec.id, poseId));
      this.selectedPartId.value = firstPart(spec).id;
      this.selectedView.value = defaultViewFor(spec, poseId);
      this.modelReady.value = false;
    });
    void this.#save();
    // A different pose is a different asset.
    this.#pendingSwitch = true;
    this.#scheduleRender();
    this.status.value = say("cmf_model_switched");
  }

  // ---- fold -----------------------------------------------------------------

  setFold(value: number): void {
    const spec = this.spec.value;
    if (!spec.motion) return;
    const fold = clampProgress(value);
    this.#setRecipe({ ...this.recipe.value, fold, pose: poseForFold(fold) });
    if (spec.motion === "duo") this.#duo?.send({ type: "fold", progress: fold });
    else this.#studio?.setNeoFold(spec, fold);
  }

  stopMotion(): void {
    window.cancelAnimationFrame(this.#motionFrame);
    this.#motionFrame = 0;
    this.motionPlaying.value = false;
  }

  toggleMotion(): void {
    if (this.motionPlaying.value) {
      this.stopMotion();
      void this.#save();
    } else {
      this.animateFold(this.fold.value < 0.5 ? 1 : 0);
    }
  }

  animateFold(target: number): void {
    const spec = this.spec.value;
    if (!spec.motion) return;
    this.stopMotion();
    const from = this.fold.value;
    const to = clampProgress(target);
    if (reducedMotion() || Math.abs(to - from) < 0.001) {
      this.setFold(to);
      void this.#save();
      return;
    }
    const modelId = spec.id;
    const start = performance.now();
    const duration = Math.max(350, Math.abs(to - from) * 1800);
    const easing = spec.motion === "neo" ? neoEaseProgress : easeProgress;
    this.motionPlaying.value = true;
    const tick = (now: number): void => {
      if (this.recipe.value.model !== modelId || !this.motionPlaying.value) return;
      const progress = Math.min(1, (now - start) / duration);
      this.setFold(from + (to - from) * easing(progress));
      if (progress < 1) {
        this.#motionFrame = window.requestAnimationFrame(tick);
      } else {
        this.stopMotion();
        void this.#save();
      }
    };
    this.#motionFrame = window.requestAnimationFrame(tick);
  }

  // ---- views ----------------------------------------------------------------

  selectView(name: string): void {
    if (!this.views.value.some((view) => view.name === name)) return;
    batch(() => {
      this.selectedView.value = name;
      this.viewIsCustom.value = false;
    });
    this.#applyView(name, true);
    this.#menuChanged();
  }

  resetView(): void {
    // On the Duo this is also the way back from a drag: a turned device needs
    // a named angle to return to.
    if (!this.selectedView.value) this.selectedView.value = "02-back";
    this.viewIsCustom.value = false;
    this.#applyView(this.selectedView.value, true);
    this.#menuChanged();
  }

  /** The view the menus mark: none once the camera was dragged off a named view. */
  get currentView(): string {
    return this.viewIsCustom.value ? "" : this.selectedView.value;
  }

  #applyView(name: string, animate: boolean): void {
    if (this.spec.value.renderer === "lotus") {
      this.#duo?.send({ type: "view", name });
      return;
    }
    const view = this.views.value.find((entry): entry is CameraView => entry.name === name && isCameraView(entry));
    if (view) this.#studio?.frame(view, animate);
  }

  /** The Duo viewer reports the named angle the pointer settled on. */
  #duoAngle(angle: string): void {
    if (this.spec.value.motion !== "duo") return;
    // The scene offers corners the studio does not list; such an angle means
    // no listed view is current any more.
    const known = this.views.value.some((view) => view.name === angle);
    batch(() => {
      if (known) this.selectedView.value = angle;
      this.viewIsCustom.value = !known;
    });
    this.#menuChanged();
  }

  // ---- capabilities and loading --------------------------------------------

  async #refreshCapabilities(): Promise<void> {
    const requested = this.recipe.value.model;
    const spec = this.spec.value;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), CAPABILITIES_TIMEOUT_MS);
    const assetProbe = fetch(assetUrlFor(spec, this.pose.value), {
      method: "HEAD",
      signal: controller.signal,
      cache: "no-store",
    }).then(
      (response) => response.ok,
      () => false,
    );
    const [available, serverExport] = await Promise.all([assetProbe, requestCapabilities(this.#client)]);
    window.clearTimeout(timer);
    if (this.recipe.value.model !== requested) return;
    batch(() => {
      this.canRender.value = available;
      // Every shipped USDZ exports in the browser; the Duo's scene cannot go
      // through the USD-only server path either.
      this.canExport.value = spec.motion !== "duo" && (available || serverExport);
      if (!available) this.emptyMessage.value = say("cmf_preview_unavailable");
    });
    this.#menuChanged();
    if (available) this.#scheduleRender();
    else this.#cancelRender();
  }

  #renderKey(): string {
    const spec = this.spec.value;
    return `${spec.id}|${spec.renderer ?? "usd"}|${assetUrlFor(spec, this.pose.value)}|${spec.motion ? "motion" : this.pose.value}`;
  }

  #cancelRender(): void {
    this.#requestId += 1;
    this.#abort?.abort();
    this.#abort = null;
    this.#activeKey = "";
    this.refreshing.value = false;
  }

  #scheduleRender(): void {
    if (!this.#surface || !this.canRender.value) return;
    const key = this.#renderKey();
    // Capability refresh and attach can both ask for the same asset during
    // startup; coalesce instead of aborting the first download.
    if (this.#activeKey === key && this.#abort) return;
    this.#abort?.abort();
    const abort = new AbortController();
    const requestId = ++this.#requestId;
    this.#abort = abort;
    this.#activeKey = key;
    batch(() => {
      this.refreshing.value = true;
      this.status.value = say(this.spec.value.renderer === "lotus" ? "cmf_model_loading" : "cmf_model_rendering");
    });
    const run =
      this.spec.value.renderer === "lotus"
        ? this.#loadDuo(requestId, abort.signal)
        : this.#loadUsd(requestId, abort.signal);
    void run.finally(() => {
      if (this.#requestId === requestId && this.#abort === abort) {
        this.#abort = null;
        this.#activeKey = "";
        this.refreshing.value = false;
      }
    });
  }

  #studioFor(surface: Surface): Promise<Studio> {
    if (!this.#studioPromise) {
      // three.js and the USD loader are the heavy part of the app: fetched
      // on the first three.js device, never for the Duo.
      this.#studioPromise = import("../render/studio.ts").then(async ({ Studio }) => {
        const studio = await Studio.create(surface.canvas, surface.viewport, () => this.#suspended || document.hidden);
        studio.onOrbit = () => {
          this.viewIsCustom.value = true;
          this.#menuChanged();
        };
        this.#studio = studio;
        return studio;
      });
    }
    return this.#studioPromise;
  }

  // The static source USDZ, recoloured in the browser; the host's server
  // export only when the asset is unreachable.
  async #fetchModel(recipe: Recipe, signal: AbortSignal): Promise<ArrayBuffer> {
    const spec = modelSpec(recipe.model);
    try {
      const response = await fetch(assetUrlFor(spec, activePose(spec, recipe.pose)), { signal });
      if (response.ok) return await response.arrayBuffer();
    } catch (error) {
      if (isAbort(error)) throw error;
    }
    const bytes = await requestServerExport(
      this.#client,
      serviceRecipe(spec.motion === "neo" ? { ...recipe, pose: "open" } : recipe),
    );
    return bytes.slice().buffer;
  }

  async #loadUsd(requestId: number, signal: AbortSignal): Promise<void> {
    const surface = this.#surface;
    if (!surface) return;
    this.#disposeDuo();
    const recipe = this.recipe.value;
    const spec = modelSpec(recipe.model);
    const current = (): boolean => requestId === this.#requestId;
    try {
      const [studio, buffer] = await Promise.all([this.#studioFor(surface), this.#fetchModel(recipe, signal)]);
      if (!current()) return;
      const refit = await studio.load(
        buffer,
        { spec, pose: activePose(spec, recipe.pose), fold: clampProgress(recipe.fold), parts: this.recipe.value.parts },
        current,
      );
      if (!current()) return;
      // A colour chosen while the model was loading reaches it now.
      studio.paint(spec, this.pose.value, this.recipe.value.parts);
      await this.#syncAccessories();
      if (!current()) return;
      if (this.#suspended) studio.stop();
      batch(() => {
        this.modelReady.value = true;
        this.emptyMessage.value = null;
        this.status.value = say("cmf_model_done");
      });
      // A different device is a different size: re-frame it the way a first
      // load would. A load that is overtaken can consume the switch flag
      // before the winning one commits, so the studio also says which device
      // its camera is framed for.
      if (refit || this.#pendingSwitch) {
        this.#pendingSwitch = false;
        studio.markFramed();
        this.viewIsCustom.value = false;
        this.#applyView(this.selectedView.value, false);
        studio.settleDeferredFrame();
      } else {
        studio.render();
      }
      this.#menuChanged();
    } catch (error) {
      if (isAbort(error) || !current()) return;
      const message: Message = (t) =>
        modelFailureMessage(t, errorText(error) === "empty" ? new Error(t("cmf_model_empty")) : error);
      batch(() => {
        this.status.value = message;
        if (!this.#studio?.hasModel) this.emptyMessage.value = message;
      });
    }
  }

  async #loadDuo(requestId: number, signal: AbortSignal): Promise<void> {
    const surface = this.#surface;
    if (!surface) return;
    this.#studio?.stop();
    this.#studio?.clear();
    this.#disposeDuo();
    surface.canvas.hidden = true;
    batch(() => {
      this.modelReady.value = false;
      this.emptyMessage.value = say("cmf_model_loading");
    });
    const spec = this.spec.value;
    try {
      const duo = await DuoViewer.load(
        surface.viewport,
        this.t.value(spec.labelKey),
        new URL(spec.asset, document.baseURI).href,
        (angle) => this.#duoAngle(angle),
        signal,
      );
      if (requestId !== this.#requestId) {
        duo.dispose();
        return;
      }
      this.#duo = duo;
      batch(() => {
        this.modelReady.value = true;
        this.emptyMessage.value = null;
        this.status.value = say(spec.motion ? "cmf_motion_ready" : "cmf_official_ready");
      });
      this.#sendDuoColors();
      if (spec.motion) this.setFold(this.fold.value);
      else duo.send({ type: "view", name: this.selectedView.value });
      if (this.#suspended) duo.send({ type: "suspend" });
      this.#menuChanged();
    } catch (error) {
      if (error instanceof AbortedError || requestId !== this.#requestId) return;
      const message: Message = (t) => modelFailureMessage(t, errorText(error) === "timeout" ? new Error("") : error);
      batch(() => {
        this.status.value = message;
        this.emptyMessage.value = message;
      });
    }
  }

  #disposeDuo(): void {
    this.#duo?.dispose();
    this.#duo = null;
  }

  #sendDuoColors(): void {
    const spec = this.spec.value;
    const parts = this.recipe.value.parts;
    this.#duo?.send({
      type: "colors",
      parts,
      colors: Object.fromEntries(spec.parts.map((part) => [part.id, finishFor(spec, parts[part.id]).hex])),
    });
  }

  /** Repaints the shown model, or rebuilds it when the shown one is another device. */
  #updateModel(): void {
    const spec = this.spec.value;
    if (spec.renderer === "lotus") {
      this.#sendDuoColors();
      return;
    }
    // Never paint one device (or pose) in another's finishes: when the shown
    // model is not the recipe's, rebuild instead.
    if (this.#studio?.paint(spec, this.pose.value, this.recipe.value.parts)) {
      void this.#syncAccessories();
      this.status.value = say("cmf_model_live");
      return;
    }
    this.#scheduleRender();
  }

  // ---- exports --------------------------------------------------------------

  #setBusy(busy: boolean, message?: Message): void {
    batch(() => {
      this.busy.value = busy;
      if (message) this.status.value = message;
    });
    if (busy) this.stopMotion();
    this.#menuChanged();
  }

  async exportUsdz(): Promise<void> {
    const spec = this.spec.value;
    if (spec.motion === "duo") {
      this.status.value = say("cmf_duo_usdz_unavailable");
      return;
    }
    if (this.busy.value) return;
    this.#setBusy(true, say("cmf_exporting"));
    const recipe = this.recipe.value;
    try {
      let blob: Blob;
      try {
        const response = await fetch(assetUrlFor(spec, this.pose.value), { cache: "force-cache" });
        if (!response.ok) throw new Error(response.statusText || `HTTP ${response.status}`);
        const { bytes } = repackageUsdz(await response.arrayBuffer(), exportRecipe(spec, recipe));
        // fflate and the bridge return plain ArrayBuffer-backed arrays, never shared memory.
        blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: USDZ_MIME });
      } catch (error) {
        // The folding MacBook's hinge is only applied here; the server
        // exporter would ship it in the asset's own pose.
        if (spec.motion) throw error;
        const bytes = await requestServerExport(this.#client, serviceRecipe(recipe));
        // Same: the bridge delivers a structured-clone copy on a plain ArrayBuffer.
        blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: USDZ_MIME });
      }
      // The case and wallet go in as the studio shows them. Without a live stage there is nothing to take them
      // from, and the status says the file holds the device only.
      let deviceOnly = false;
      if (recipe.accessories) {
        const accessories = await this.#studio?.accessoriesUsdz().catch(() => null);
        if (accessories) {
          const device = new Uint8Array(await blob.arrayBuffer());
          const merged = mergeAccessoryUsdz(device, accessories.bytes, accessories.doubleSided);
          blob = new Blob([merged as Uint8Array<ArrayBuffer>], { type: USDZ_MIME });
        } else deviceOnly = true;
      }
      // The model built either way; claim "exported" only once the host took the file.
      const saved = await exportFile(this.#client, usdzFileName(recipe.name), USDZ_MIME, blob);
      const done = deviceOnly ? "cmf_usdz_device_only" : "cmf_export_done";
      this.status.value = say(saved ? done : "cmf_export_download_failed");
    } catch (error) {
      this.status.value = say("cmf_export_failed", errorText(error));
    } finally {
      this.#setBusy(false);
    }
  }

  async exportViews(): Promise<void> {
    if (this.busy.value) return;
    this.stopMotion();
    if (this.spec.value.renderer === "lotus") return this.#exportDuoViews();
    const studio = this.#studio;
    if (!studio?.hasModel || !this.modelReady.value) {
      this.status.value = say("cmf_export_views_unavailable");
      return;
    }
    this.#setBusy(true, say("cmf_exporting_views"));
    const recipe = this.recipe.value;
    try {
      const shots = await studio.stills(this.views.value.filter(isCameraView));
      let allSaved = true;
      for (const [name, dataUrl] of shots) {
        const saved = await exportFile(
          this.#client,
          viewFileName(recipe.name, recipe.model, name),
          PNG_MIME,
          dataUrlToPngBlob(dataUrl),
        );
        if (!saved) allSaved = false;
      }
      this.status.value = say(allSaved ? "cmf_export_views_done" : "cmf_export_views_download_failed");
    } catch (error) {
      this.status.value = say("cmf_export_views_failed", errorText(error));
    } finally {
      this.#applyView(this.selectedView.value, false);
      this.#setBusy(false);
    }
  }

  async #exportDuoViews(): Promise<void> {
    const duo = this.#duo;
    if (!duo?.ready) {
      this.status.value = say("cmf_export_views_unavailable");
      return;
    }
    const spec = this.spec.value;
    const previous = this.fold.value;
    this.#setBusy(true, say("cmf_exporting_views"));
    try {
      const shots: [string, number | null][] =
        spec.motion === "duo"
          ? [
              ["closed", 0],
              ["half", 1 / 3],
              ["open", 1],
            ]
          : this.views.value.map((view) => [view.name, null]);
      let allSaved = true;
      for (const [name, progress] of shots) {
        if (progress === null) duo.send({ type: "view", name });
        else this.setFold(progress);
        const blob = await duo.snapshot();
        const saved = await exportFile(
          this.#client,
          viewFileName(this.recipe.value.name, spec.id, name),
          PNG_MIME,
          blob,
        );
        if (!saved) allSaved = false;
      }
      this.status.value = say(allSaved ? "cmf_export_views_done" : "cmf_export_views_download_failed");
    } catch (error) {
      this.status.value = say("cmf_export_views_failed", errorText(error));
    } finally {
      if (spec.motion === "duo") this.setFold(previous);
      else duo.send({ type: "view", name: this.selectedView.value });
      this.#setBusy(false);
    }
  }

  async exportFoldVideo(): Promise<void> {
    const duo = this.#duo;
    if (!duo?.ready || this.busy.value) return;
    this.#setBusy(true, say("cmf_duo_exporting_video"));
    try {
      const { blob, mime } = await duo.record();
      const saved = await exportFile(this.#client, foldVideoFileName(this.recipe.value.name), mime || WEBM_MIME, blob);
      this.status.value = say(saved ? "cmf_duo_video_done" : "cmf_export_download_failed");
    } catch (error) {
      this.status.value = say("cmf_duo_video_failed", errorText(error));
    } finally {
      this.#setBusy(false);
    }
  }

  get duoReady(): boolean {
    return Boolean(this.#duo?.ready);
  }

  // ---- menus ----------------------------------------------------------------

  /** Whether a menu action can run now. */
  available(action: MenuAction): boolean {
    if (this.busy.value) return false;
    const view = MENU_VIEWS[action];
    if (view) return this.views.value.some((entry) => entry.name === view);
    if (action === "cmf-export-usdz") return this.canExport.value;
    if (action === "cmf-share") return this.modelReady.value;
    if (this.readOnly.value && ["cmf-save-recipe", "cmf-shuffle", "cmf-reset"].includes(action)) return false;
    if (action === "cmf-reset-view") return Boolean(this.canRender.value);
    return true;
  }

  menuState(): MenuState {
    const available: Record<string, boolean> = {};
    const checked: Record<string, boolean> = {};
    for (const action of MENU_ACTIONS) {
      available[action] = this.available(action);
      const view = MENU_VIEWS[action];
      if (view) checked[action] = this.currentView === view;
    }
    return { available, checked };
  }

  #menuChanged(): void {
    this.#onMenuChange(this.menuState());
  }

  /** Runs a menu action; answers whether this window handled it. */
  runMenuCommand(action: string): boolean {
    // Widening the tuple to test a plain string; the next line narrows after the test.
    if (!(MENU_ACTIONS as readonly string[]).includes(action)) return false;
    const known = action as MenuAction;
    if (!this.available(known)) return true;
    const view = MENU_VIEWS[known];
    if (view) {
      this.selectView(view);
      return true;
    }
    const commands: Partial<Record<MenuAction, () => unknown>> = {
      "cmf-save-recipe": () => this.saveRecipe(),
      "cmf-export-usdz": () => this.exportUsdz(),
      "cmf-share": () => this.openShare(),
      "cmf-shuffle": () => this.shuffle(),
      "cmf-reset": () => this.reset(),
      "cmf-reset-view": () => this.resetView(),
    };
    void commands[known]?.();
    return true;
  }

  // ---- lifecycle ------------------------------------------------------------

  // A hidden studio keeps a WebGL context, a model and a per-frame damping
  // loop alive. Suspend stops the loop and the in-flight load; the scene
  // stays built, so coming back is one repaint rather than a reload.
  suspend(_cause: SuspendCause): void {
    this.#suspended = true;
    this.stopMotion();
    this.#duo?.send({ type: "suspend" });
    if (this.spec.value.renderer === "lotus") return;
    this.#studio?.stop();
    if (!this.modelReady.value) this.#cancelRender();
  }

  resume(): void {
    this.#suspended = false;
    if (this.spec.value.renderer === "lotus") {
      this.#duo?.send({ type: "resume" });
      return;
    }
    const studio = this.#studio;
    if (studio) {
      studio.start();
      studio.resize();
    }
    if (!this.modelReady.value) this.#scheduleRender();
  }

  dispose(): void {
    this.stopMotion();
    this.#cancelRender();
    this.#disposeDuo();
    this.#studio?.dispose();
    this.#studio = null;
    this.#studioPromise = null;
  }
}
