# Govee

Govee lights and appliances, through Govee's cloud developer API. Written on
2026-11-11 against Govee's own developer documentation
(<https://developer.govee.com>, whose pages are also served as markdown by
appending `.md`; the index is <https://developer.govee.com/llms.txt>). The
request shapes below are the documentation's own. No call was made to the
API, and no key was used: what a real account's devices return is marked
unverified.

## What this entry covers

1. **Listing the devices and what each can do.**
2. **Reading a device's state** (on or off, brightness, color).
3. **Controlling a device**: power, brightness, color.
4. **How many requests the account may make**, which sets how often a deck
   can read.

## Route table

| Route      | Kind | Name                              | At least | Role                                                    |
| ---------- | ---- | --------------------------------- | -------- | ------------------------------------------------------- |
| considered | npm  | `@felixgeelhaar/govee-api-client` | 3.4.0    | assessed, not taken: one maintainer, heavy dependencies |

The route taken is Govee's HTTP API called with `fetch`, which needs no
package. `@felixgeelhaar/govee-api-client` is the only package found that
targets the current API; it is published under the MIT license, read on
2026-11-11 from the registry (`npm view @felixgeelhaar/govee-api-client
license repository version maintainers`, version 3.4.0) and naming
`github.com/felixgeelhaar/govee-api-client` as its repository.

## The routes at a glance

| Route                             | Reaches                                         | The user sees                                             | License evidence       | Cannot do                                                                                |
| --------------------------------- | ----------------------------------------------- | --------------------------------------------------------- | ---------------------- | ---------------------------------------------------------------------------------------- |
| HTTP, `fetch`                     | Govee's cloud for the account that owns the key | Nothing from macOS: no Automation or Accessibility prompt | none (Govee's service) | Work without internet; exceed the rate budget; read a device that is offline (see below) |
| `@felixgeelhaar/govee-api-client` | The same cloud, through a client library        | Nothing from macOS                                        | MIT, registry, 3.4.0   | Anything the HTTP route cannot; it adds a dependency tree to a deck                      |

## The key

The API takes a key the user requests in the Govee Home app (Settings ›
Apply for API Key, per <https://developer.govee.com/reference/apply-you-govee-api-key>).
Generating a new key invalidates every key the account had before, from
2026-05-15 (<https://developer.govee.com/changelog/important-policy-update-important-notice-regarding-api-key-security-management>):
tell the user that making a new key breaks any other program using the old
one.

The key is a secret. The source declares it by name, `secrets: ["goveeApiKey"]`,
and its fetch or action is handed it as `secrets.goveeApiKey`; the code reads
no file and no variable (see the README for the store). The user stores it
once, in the deck's project, from the clipboard so it never appears in a
command line or a transcript:

```bash
pbpaste | pnpm exec liquideck-secrets set goveeApiKey
```

Worked calls below use the placeholder `secrets.goveeApiKey`. Never write a
real key in a source, a test, a note or the conversation.

## Calling the API

Base URL `https://openapi.api.govee.com`, header `Govee-API-Key`, JSON bodies.
Every request after the device list carries a `requestId` (any unique string)
that the response echoes back. A success is HTTP 200 with `"code": 200` in the
body; the documentation lists 400 and 404 for a bad request and an unknown
device, and 429 when a limit is hit.

Each call is one `fetch` with the method, the URL, the `Govee-API-Key` header
set to `secrets.goveeApiKey`, and, for a POST, a `JSON.stringify`ed body. A
response that is not HTTP 200, or whose body `code` is not 200, is a failure:
throw with the status and the path (never the key), so the refresh fails and
the key shows stale. That is the whole client; the deck writes it, and a
library is not needed.

**Listing devices** (`GET /router/api/v1/user/devices`). Returns `data`, one
item per device with `sku` (the model), `device` (its id), `deviceName`,
`type` (such as `devices.types.light`) and `capabilities`. A capability is a
`type` and an `instance` with the values the device accepts: `powerSwitch`
(enum, on `1` and off `0`), `brightness` (a range), `colorRgb` (a range
`0`–`16777215`), `colorTemperatureK`, scenes and more. Read the list once and
keep it; do not ask for it on every refresh.

**Reading state** (`POST /router/api/v1/device/state`). Body: `{ "requestId": <uuid>, "payload": { "sku": <sku>, "device": <device> } }`.
Answer: `payload.capabilities`, a list of `{ type, instance, state: { value } }`.

The capability with `type: "devices.capabilities.online"` says whether the
device is reachable. When its value is `false` the rest of the answer is
the last state the cloud knew, which the documentation says has no
reference value: treat the device as unreadable, not as off.

**Controlling a device** (`POST /router/api/v1/device/control`), one
capability per call. Body: `{ "requestId": <uuid>, "payload": { "sku":
<sku>, "device": <device>, "capability": { "type": <type>, "instance":
<instance>, "value": <value> } } }`. The three worked capabilities:

| Need       | `type`                               | `instance`    | `value`                                |
| ---------- | ------------------------------------ | ------------- | -------------------------------------- |
| Power      | `devices.capabilities.on_off`        | `powerSwitch` | `1` on, `0` off                        |
| Brightness | `devices.capabilities.range`         | `brightness`  | a number inside the device's own range |
| Color      | `devices.capabilities.color_setting` | `colorRgb`    | one integer, `0` to `16777215`         |

The color value is one integer from red, green and blue; the
documentation gives the range `0`–`16777215` and says to combine the three
values, without writing the bit layout, so confirm `(r << 16) | (g << 8) | b`
against a real strip at design time. The `brightness` range's bounds and the
accepted values per model come from the device's own `capabilities`, not
from this entry.

## The rate budget

From the documentation's own table (read 2026-11-11 on the Get Device State
and Control You Device pages; a 429 means a limit was hit):

| Endpoint                        | Counted per | Allowed                                  |
| ------------------------------- | ----------- | ---------------------------------------- |
| `/router/api/v1/user/devices`   | account     | 30 per minute                            |
| `/router/api/v1/device/control` | account     | 12 per second (burst 80), 720 per minute |
| `/router/api/v1/device/control` | device      | 2 per second (burst 6), 120 per minute   |
| `/router/api/v1/device/state`   | device      | 30 per minute                            |
| `/router/api/v1/device/scenes`  | device      | 30 per minute                            |

What that means for a deck: reading state at the default 30 s cadence is two
requests a minute per device, inside the budget; a source that reads every
device in a house shares only the per-device limit, not a per-account one.
A press that sends a control call per press stays inside the per-device
limit unless the key repeats faster than twice a second. A dial turned
quickly can exceed it, so a dial's handler sends the latest value after a
pause rather than every tick. The documentation says nothing about a daily
cap; none is claimed here.

## Packages

Checked on 2026-11-11 with `npm search govee` and `npm view`:

- **`@felixgeelhaar/govee-api-client` 3.4.0**: a TypeScript client for the
  current API (its calls go to `/router/api/v1/user/devices`,
  `/device/state`, `/device/control`, `/device/scenes`). MIT, one maintainer
  on the registry, created 2025-07-22, last published 2026-10-13, with
  runtime dependencies that include `axios`, `pino`, `zod`, `fflate` and
  `nanoid`. Not taken: the API is five endpoints and the helper above covers
  the calls a deck makes, so the library adds a dependency tree, and the
  maintenance of a single author, for a few lines.
- **Packages last published in 2022 or earlier** (several wrap an earlier
  API version or Bluetooth): not assessed.
- **Packages for Homebridge, ioBroker and Matterbridge**: plugins for those
  hosts, not libraries a deck can call.
- **Local-network control** (some Govee models answer on the user's network
  without the cloud): a different route with its own protocol, model support
  and discovery, not covered by this entry.

There is no package from Govee itself, and none from a source with more than
one maintainer, that targets the current API as of the check. The absence is
why this entry gives the calls.

## Subscribing to events

The API has an MQTT channel (`mqtts://mqtt.openapi.govee.com:8883`, the key as
username and password) that pushes device events such as an ice machine
reporting low water, only for devices whose capabilities include
`devices.capabilities.event`. It carries events, not a light's state. A
runtime dependency on an MQTT client is a decision for the curator and the
user; this entry does not take it.

## Not possible on this route

- Anything while the internet or Govee's service is down.
- Real-time light state: the state endpoint is polled, within the budget.
- The state of an offline device; the cloud's answer is stale.
- Several capabilities in one control call.

## Which route suits which job

- **Show a light's power or brightness:** a state read per device at a
  cadence of 30 s or slower.
- **Switch, dim or color a light on a press:** a control call per press.
- **Anything beyond that** (scenes, segments, music mode): the documentation
  pages under <https://developer.govee.com/reference/control-you-devices>,
  with the device's own `capabilities` as the authority on what it accepts.

Whichever is chosen, the source's test serves the response itself, shaped as
the documentation shows; no test calls Govee or uses a real key.
