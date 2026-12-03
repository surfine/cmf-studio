import { render } from "preact";
import { Controller } from "./app/controller.ts";
import {
  connect,
  onAppearance,
  onLanguage,
  onLaunch,
  onLifecycle,
  onMenuCommand,
  pushMenuState,
  setTitle,
} from "./bridge/bridge.ts";
import { cardAppearanceId } from "./share/appearance-ids.ts";
import { App } from "./ui/App.tsx";
import "./styles/cmf-studio.css";

async function main(): Promise<void> {
  const root = document.getElementById("app");
  if (!root) return;
  const client = await connect();
  const studio = new Controller(client);
  document.documentElement.lang = studio.language.value === "zh" ? "zh-CN" : "en";
  onMenuCommand(client, (action) => studio.runMenuCommand(action));
  onLifecycle(client, {
    suspend: (cause) => studio.suspend(cause),
    resume: () => studio.resume(),
    dispose: () => studio.dispose(),
  });
  // The card's default dress is the appearance the desk shows this window in.
  onAppearance(client, (appearance) => {
    studio.deskAppearance.value = cardAppearanceId(appearance.id);
  });
  onLanguage(client, (language) => {
    studio.language.value = language;
    document.documentElement.lang = language === "zh" ? "zh-CN" : "en";
    setTitle(client, studio.t.value("cmf_studio_title"));
  });
  setTitle(client, studio.t.value("cmf_studio_title"));
  studio.onMenuChange = (state) => pushMenuState(client, state);
  // A second outfit link while the studio is open arrives as launch.changed.
  onLaunch(client, (launch) => studio.openLaunch(launch));
  render(<App studio={studio} />, root);
  await studio.start();
}

void main();
