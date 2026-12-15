/** Browser entry: composes Session, API Client and view (walking skeleton, #4). */
import { ApiClient } from "./api-client.ts";
import { readLaunch } from "./launch.ts";
import { MESSAGES } from "./messages.ts";
import { startSession, type ViewState } from "./session.ts";

const launch = readLaunch(location.hash, sessionStorage);
history.replaceState(null, "", location.pathname + launch.cleanFragment);

const state = await startSession(
  launch.token,
  new ApiClient(launch.token ?? ""),
);
render(state);

function render(state: ViewState) {
  const project = document.getElementById("project")!;
  const main = document.getElementById("main")!;
  if (state.kind === "ready") {
    project.textContent = state.projectName;
    main.textContent = "";
  } else {
    const message = document.createElement("p");
    message.className = "message";
    message.setAttribute("role", "alert");
    message.textContent = MESSAGES[state.message];
    main.replaceChildren(message);
  }
  document.body.dataset.state = state.kind;
}
