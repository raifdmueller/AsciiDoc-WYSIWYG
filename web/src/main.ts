/** Browser entry: the editor page with the local backend (arc42 chapter 5). */
import { ApiClient } from "./api-client.ts";
import { startEditor } from "./editor-app.ts";
import { readLaunch } from "./launch.ts";

const launch = readLaunch(location.hash, sessionStorage);
await startEditor(new ApiClient(launch.token ?? ""), launch);
