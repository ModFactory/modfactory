/**
 * Default port. 6633 spells "MODF" on a phone keypad.
 * Override with MODFACTORY_PORT. If you pick another, check Chrome's blocked-port
 * list first (e.g. 6665-6669 and 6697 fail with ERR_UNSAFE_PORT).
 */
export const DEFAULT_PORT = 6633

export const DEFAULT_SERVER_URL = `http://localhost:${DEFAULT_PORT}`

/** Path of the MCP endpoint on a ModFactory server. */
export const MCP_PATH = '/mcp'

/** Name of the <meta> tag the /connect page uses to hand config to ModCap. */
export const CONNECT_META_NAME = 'modfactory-config'

/** Header ModCap sends with every ingest call so the server can log versions. */
export const MODCAP_VERSION_HEADER = 'x-modcap-version'

/** ModCap's public Chrome Web Store listing: where the setup wizard and /connect send people. */
export const MODCAP_STORE_URL =
  'https://chromewebstore.google.com/detail/modcap/olcepjgfoocjaeilbonmdcllamiepfpe'

/** How long a participant's connect link works, unless it's used first. */
export const INVITE_TTL_DAYS = 7

/**
 * Where a participant's ModCap access stands. Derived on the server from their invite and
 * extension token, so the console and the rules agree.
 */
export const PARTICIPANT_ACCESS = [
  'not_invited',
  'invited',
  'invite_expired',
  'connected',
  'disabled',
] as const
export type ParticipantAccess = (typeof PARTICIPANT_ACCESS)[number]

export const ID_PREFIX = {
  user: 'usr',
  session: 'ses',
  token: 'tok',
  project: 'prj',
  participant: 'ptc',
  /** A named business task, e.g. "Add Customer". */
  flow: 'flw',
  /** One participant's recording of a flow. */
  capture: 'cap',
  /** An admin asking a participant to capture a flow. */
  request: 'req',
  event: 'evt',
  finding: 'fnd',
  blob: 'blb',
} as const

export type IdPrefix = (typeof ID_PREFIX)[keyof typeof ID_PREFIX]
