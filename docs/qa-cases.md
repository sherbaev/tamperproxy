# Test every state of a mobile app: QA cases and scenarios

[← Back to the README](../README.md)

![A QA case with four scenarios; Server error is switched on](img/qa-cases.png)

> [!IMPORTANT]
> **A case is one item from your test plan. A scenario is one state of the app to check in that case.**
> Flip a scenario's switch and every tamper it needs goes on, while every other scenario goes off.

For testers who check the same screens in several states, so you never switch rules one by one.

| | What it is | Example |
|---|---|---|
| **Case** | One item from your test plan: a number (free text), with an optional name and link | `TC-2481`, a Jira key |
| **Scenario** | One state to check inside a case, with an optional note on what to look for | *0%*, *30%*, *Empty list*, *Server error* |
| **Tamper** | An ordinary rule (Map Local, Rewrite, Delay…) that belongs to a scenario | `GET /api/progress` → `mocks/progress_30.json` |

```
TC-2481 · Profile progress
├── 0%               off
├── 30%              on    ← the app is in this state, all its tampers apply
└── 100%             off
TC-2502 · Order list
├── Empty list       off
├── Server error     off
├── Slow network     off
└── Session expired  off
```

## Examples

**`TC-2481` · Profile progress:** one call, a different mock for each state.

| Scenario | Tampers | What to check |
|---|---|---|
| **0%** | Map Local `GET /api/progress` → `mocks/progress_0.json` | Empty bar, button says *Start* |
| **30%** | Map Local `GET /api/progress` → `mocks/progress_30.json` | Orange bar, button says *Continue* |
| **100%** | Map Local `GET /api/progress` → `mocks/progress_100.json` | Full bar, button says *Done* |

**`TC-2502` · Order list:** one screen, every way the backend can let it down.

| Scenario | Tampers | What to check |
|---|---|---|
| **Empty list** | Map Local `GET /api/orders` → `responses/200_empty_list.json` | The empty message shows, not a blank screen |
| **Server error** | Map Local `GET /api/orders` → `responses/500_server_error.json`, status 500 | Error message with a way to retry |
| **Slow network** | Delay `GET /api/orders` by 3000 ms | Loading state shows, nothing loads twice |
| **Session expired** | Rewrite `GET /api/orders` to status 401 | The app goes back to login |

**`TC-2610` · Checkout:** a scenario can hold several tampers, on different calls.

| Scenario | Tampers | What to check |
|---|---|---|
| **Payment fails** | Map Local `GET /api/cart` → `mocks/cart_two_items.json`<br>Map Local `POST /api/payments` → `responses/500_server_error.json`, status 500 | The error shows and the cart keeps its two items |
| **Staging payments** | Map Remote `/api/payments/` → `https://staging.example.com` | The whole payment flow works on staging |
| **Odd cart total** | Breakpoint on the response of `GET /api/cart` | Edit the total live and see how the screen copes |

## Set one up

1. In the sidebar's **QA Cases**, click **+** and type the case number.
2. **Add scenario**: name it and, optionally, say what to check.
3. **Add tamper**, or **Mock** a request in Traffic while the scenario is open. The new rule goes into that scenario.

## Test with it

1. Click a scenario to see its tampers. This changes nothing in the app.
2. Flip its switch: the app is now in that state. **Only one scenario of all cases is on at a time**,
   so turning one on turns off the others, in every case.
3. The status bar says what is on (*Now testing TC-2481 · 30%*). The traffic filter **This case · TC-2481**
   shows only the calls that this case's tampers handled.
4. **Turn off**, in the status bar or the case header, switches every scenario off.

## Good to know

- Switching scenarios leaves rules and groups outside cases alone. They stay on, and the first match
  wins, so one higher in the list can answer before your scenario does. If a scenario seems to do
  nothing, look in **Tools → All rules**.
- A case number is unique, up to 80 characters, with no `/`. A scenario name is unique inside its case,
  so *Server error* can exist in several cases. Changing a case's number keeps its scenarios and tampers.
- Deleting a case or scenario also deletes its tampers. The message that follows offers **Undo**.

<details>
<summary><b>How cases are stored in rules.json</b></summary>

```json
{
  "cases": [{"id": "TC-2481", "title": "Profile progress", "link": "https://example.com/TC-2481"}],
  "groups": [{"name": "TC-2481 / 30%", "case": "TC-2481", "label": "30%", "enabled": true,
              "note": "Orange bar, button says Continue"}],
  "rules": [{"note": "30% done", "group": "TC-2481 / 30%", "url_regex": "/api/progress(\\?|$)",
             "action": "map_local", "local_file": "mocks/progress_30.json", "status_code": 200}]
}
```

A scenario is a group with `"case"` and `"label"`, named `"<case> / <label>"`; a rule joins it with
`"group"`. Share cases by sending this file, or with **Settings → Import / export**. An AI assistant
can build and switch them too: see [MCP server](ai-assistants.md#mcp-server).

</details>
