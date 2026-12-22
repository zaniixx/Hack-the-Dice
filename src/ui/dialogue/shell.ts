/**
 * What the player's actions look like in their terminal.
 *
 * The dice are the hack; the terminal is the paperwork. Every board action
 * becomes a believable shell command and its output: a node starts with an
 * `nmap` service scan whose ports fit the target, a roll is `./dice --throw`,
 * an execute is an exploit with the payload spelled out as Bits x Mult, a
 * breach drops a root shell, a trace ends the session. Boss rules show up the
 * way a defender's tooling would report them (EDR quarantine, HTTP 429, a
 * ransom fee, a VM restore).
 *
 * Pure functions: they return lines; the terminal types them.
 */

export type Tone = 'cmd' | 'out' | 'ok' | 'warn' | 'err' | 'dim' | 'sys';

export interface ShellLine {
  kind: 'cmd' | 'out';
  text: string;
  tone?: Tone;
}

const cmd = (text: string): ShellLine => ({ kind: 'cmd', text });
const out = (text: string, tone: Tone = 'out'): ShellLine => ({ kind: 'out', text, tone });

const hashStr = (s: string): number => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
};

export interface NodeInfo {
  name: string;
  corp: string;
  server: number;
  node: number;
  boss: string | null;
}

/** A stable private address for a node: same node, same IP, every run. */
export function nodeIp(n: NodeInfo): string {
  const h = hashStr(`${n.corp}|${n.name}|${n.server}`);
  return `10.${(n.server * 7 + 6) % 250}.${(h >>> 8) % 250 + 1}.${(h % 240) + 10}`;
}

/** The hostname nmap would print: `billing-api.omnidyne.corp`. */
export function nodeHost(n: NodeInfo): string {
  const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `${slug(n.name)}.${slug(n.corp).split('-')[0]}.corp`;
}

type Port = [string, string, string];

/** Ordinary services, picked per node. */
const POOL: Port[] = [
  ['22/tcp', 'ssh', 'OpenSSH 8.9p1'],
  ['80/tcp', 'http', 'nginx 1.24.0'],
  ['3306/tcp', 'mysql', 'MySQL 8.0.36'],
  ['5432/tcp', 'postgresql', 'PostgreSQL 15.4'],
  ['6379/tcp', 'redis', 'Redis 7.2 noauth'],
  ['8080/tcp', 'http-proxy', 'Apache Tomcat 9'],
  ['9200/tcp', 'http', 'Elastic 8.12'],
  ['161/udp', 'snmp', 'SNMPv2c (public)'],
  ['2375/tcp', 'docker', 'Docker 24 noTLS'],
  ['27017/tcp', 'mongodb', 'MongoDB 6.0'],
  ['1883/tcp', 'mqtt', 'Mosquitto 2.0'],
  ['502/tcp', 'modbus', 'Modbus/TCP'],
  ['3389/tcp', 'rdp', 'xrdp (NLA off)'],
  ['11211/udp', 'memcache', 'memcached 1.6'],
];

/** What each boss's machine exposes. Real ports for what they are. */
const BOSS_PORTS: Record<string, Port[]> = {
  antivirus: [['8443/tcp', 'https', 'ScrubbAV 98 mgmt']],
  encryption: [['5696/tcp', 'kmip', 'KEYMASTER HSM']],
  watchdog: [['554/tcp', 'rtsp', 'GoodBoyCam 0.9b']],
  ratelimiter: [['443/tcp', 'https', 'throttle-lb (429)']],
  wraith: [['1080/tcp', 'socks5', '??? (9 hops)']],
  ransomware: [['445/tcp', 'smb', 'LennyVault NAS']],
  sandbox: [['5900/tcp', 'vnc', 'MotherOS VMM']],
  revenant: [['10000/tcp', 'ndmp', 'LAZARUS LTO-9']],
};

const row = ([p, s, v]: Port) => `${p.padEnd(10)}open  ${s.padEnd(11)}${v}`;

/** Node start: a service scan of the target. */
export function recon(n: NodeInfo): ShellLine[] {
  const ip = nodeIp(n);
  const h = hashStr(n.name + n.server);
  const a = h % POOL.length;
  let b = (h >>> 7) % POOL.length;
  if (b === a) b = (b + 1) % POOL.length;
  const ports: Port[] = [POOL[a], POOL[b]];
  ports.sort((a, b) => parseInt(a[0]) - parseInt(b[0]));
  if (n.boss) ports.push(...(BOSS_PORTS[n.boss] ?? []));
  else ports.push(['443/tcp', 'https', 'nginx 1.24.0']);
  return [
    cmd(`nmap -sV -T4 ${ip}`),
    out(`Nmap scan report for ${nodeHost(n)} (${ip})`, 'dim'),
    out(`${'PORT'.padEnd(10)}STATE ${'SERVICE'.padEnd(11)}VERSION`, 'dim'),
    ...ports.map(p => out(row(p), n.boss && p === ports[ports.length - 1] ? 'warn' : 'out')),
    out(`Nmap done: 1 IP address (1 host up)`, 'dim'),
  ];
}

/** Dice label as the shell names it: d1, d2 … left to right. */
export const dieLabel = (index: number) => `d${index + 1}`;

export function rollCmd(count: number): ShellLine[] { return [cmd(`./dice --throw ${count}`)]; }

export function rerollCmd(indices: number[]): ShellLine[] {
  return [cmd(`./dice --reroll ${indices.map(dieLabel).join(',')}`)];
}

/** The dice have settled: the values, locked ones marked. */
export function settled(values: { value: number; locked: boolean }[]): ShellLine[] {
  return [out(`[*] ${values.map(v => (v.locked ? `[${v.value}]` : ` ${v.value} `)).join('')}`, 'out')];
}

export function lockCmd(index: number, locked: boolean): ShellLine[] {
  return [cmd(`${locked ? 'lock' : 'unlock'} ${dieLabel(index)}`)];
}

export function exploitCmd(n: NodeInfo, bits: number, mult: number): ShellLine[] {
  const m = Number.isInteger(mult) ? String(mult) : mult.toFixed(2).replace(/0+$/, '');
  return [cmd(`./exploit --payload ${Math.round(bits)}x${m} --target ${nodeIp(n)}`)];
}

export function hitResult(damage: number, hp: number, max: number): ShellLine[] {
  const tone: Tone = damage >= max * 0.35 ? 'ok' : damage < max * 0.05 ? 'dim' : 'out';
  return [out(`[+] ${Math.round(damage)} dmg -> firewall ${Math.max(0, Math.ceil(hp))}/${max}`, tone)];
}

export function breach(reward: number): ShellLine[] {
  return [
    out('[+] firewall down. shell obtained.', 'ok'),
    cmd('id'),
    out('uid=0(root) gid=0(root) groups=0(root)', 'ok'),
    out(`[+] exfil complete: +${reward} scrap`, 'ok'),
  ];
}

export function traced(n: NodeInfo): ShellLine[] {
  return [
    out('[!] SIEM alert: correlated IOC on your C2', 'err'),
    out('[!] connection traced. session terminated.', 'err'),
    out(`Connection to ${nodeIp(n)} closed by remote host.`, 'dim'),
  ];
}

export function abilityCmd(id: string, refused: boolean): ShellLine[] {
  return [
    cmd(`./tools/${id.toLowerCase().replace(/[^a-z0-9]+/g, '-')} --run`),
    refused ? out('bash: permission denied (contained)', 'err') : out('[+] ok', 'ok'),
  ];
}

export function artifactOrder(ids: string[]): ShellLine[] {
  return [cmd(`rig --chain ${ids.join(',')}`), out('[*] payload chain reordered', 'dim')];
}

/** A boss rule firing, the way the defender's tooling would log it. */
export function ruleLine(rule: string, fired: boolean, dice: string[], amount?: number): ShellLine[] {
  const list = dice.join(' ');
  switch (rule) {
    case 'quarantine': return [out(`[!] EDR: quarantined ${list || 'a die'}`, 'warn')];
    case 'cipher': return [out('[!] no pair: cipher absorbed 90% of payload', 'warn')];
    case 'cipher-bypassed': return [out('[+] pair found: cipher bypassed', 'ok')];
    case 'absorb': return [out(`[!] watchdog ate ${list || 'your low dice'}`, 'warn')];
    case 'rate-limit': return [out(`[!] HTTP 429: ${list || 'extra dice'} queued`, 'warn')];
    case 'regen': return [out(`[!] proxy chain rebuilt +${amount ?? '?'} firewall`, 'warn')];
    case 'ransom': return [out(`[!] ransom fee paid: -${amount ?? 3} scrap`, 'warn')];
    case 'ransom-unpaid': return [out('[!] fee unpaid: payload halved', 'err')];
    case 'contain': return [out('[!] sandbox: ability charges set to 0', 'warn')];
    case 'restore': return [out(`[!] restore point loaded: firewall back to ${amount ?? '40%'}`, 'err')];
    default: return fired ? [out(`[!] ${rule}`, 'warn')] : [];
  }
}
