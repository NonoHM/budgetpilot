import { execFileSync } from 'node:child_process';
import {
	chmodSync,
	copyFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync
} from 'node:fs';
import { hostname, networkInterfaces, tmpdir } from 'node:os';
import path from 'node:path';

/** The image under test, under the name the Compose files give it and a tag of its own. */
const IMAGE = process.env.INSTALL_IMAGE ?? '';
const TAG = 'install-test';
/** Not 3000: the port a real instance on this machine would hold. */
const APP_PORT = 3987;
const PROXY_TLS_PORT = 3988;

export const DATABASES = {
	sqlite: { overlay: null, provider: 'sqlite' },
	postgresql: { overlay: 'docker-compose.postgres.yml', provider: 'postgresql' },
	mariadb: { overlay: 'docker-compose.mysql.yml', provider: 'mysql' }
} as const;
export type Database = keyof typeof DATABASES;

/** The address another device on the network would type. */
function lanAddress(): string {
	const found = Object.entries(networkInterfaces())
		.filter(([name]) => !/^(docker|br-|veth)/.test(name))
		.flatMap(([, addresses]) => addresses ?? [])
		.find(({ family, internal }) => family === 'IPv4' && !internal);
	if (!found) throw new Error('This machine has no network address, so no LAN install to test.');
	return found.address;
}

const LAN = lanAddress();
const NAME = hostname().toLowerCase();

export interface Access {
	/** Where docs describe it, for whoever reads the failure. */
	guide: string;
	url: string;
	/** What the browser has to answer: on a page it trusts, a LAN install would prove nothing. */
	secureContext: boolean;
	publicInstance?: false;
	proxy?: 'caddy' | 'nginx';
	/** A browser known not to stay signed in there. The test fails the day it does, so the line goes. */
	signInRefusedBy?: 'webkit';
}

export const ACCESSES: Record<string, Access> = {
	localhost: {
		guide: 'getting-started.md, option A with another port',
		url: `http://localhost:${APP_PORT}`,
		secureContext: true,
		// Safari before version 27 as well (#2020).
		signInRefusedBy: 'webkit'
	},
	'LAN address': {
		guide: 'getting-started.md, « Reaching it from another device »',
		url: `http://${LAN}:${APP_PORT}`,
		secureContext: false,
		publicInstance: false
	},
	'LAN name': {
		guide: 'configuration.md, « PUBLIC_INSTANCE and the session cookie »',
		url: `http://${NAME}:${APP_PORT}`,
		secureContext: false,
		publicInstance: false
	},
	'Caddy, by name': {
		guide: 'reverse-proxy.md, « Testing without a domain »',
		url: `https://${NAME}`,
		secureContext: true,
		proxy: 'caddy'
	},
	'Caddy, by address': {
		guide: 'reverse-proxy.md, « Testing without a domain »',
		url: `https://${LAN}`,
		secureContext: true,
		proxy: 'caddy'
	},
	nginx: {
		guide: 'reverse-proxy.md, « Using your own proxy instead »',
		url: `https://${LAN}:${PROXY_TLS_PORT}`,
		secureContext: true,
		proxy: 'nginx'
	}
};

/** The block a reader pastes, read from the page so that the two cannot drift apart. */
function documentedEnvBlock(): string {
	const guide = readFileSync('docs/getting-started.md', 'utf8');
	const blocks = [...guide.matchAll(/```bash\n([\s\S]*?)```/g)]
		.map((match) => match[1])
		.filter((block) => block.startsWith('BUDGETPILOT_LOOKUP='));
	if (blocks.length !== 1)
		throw new Error(`getting-started.md has ${blocks.length} .env blocks, expected 1.`);
	return blocks[0];
}

function replaceOnce(text: string, from: string, to: string): string {
	if (text.split(from).length !== 2) throw new Error(`Expected « ${from} » exactly once.`);
	return text.replace(from, () => to);
}

/** The example with its documented edits, and nothing else. */
function caddyfile(site: string): string {
	const example = readFileSync('Caddyfile.example', 'utf8');
	const named = replaceOnce(example, '\nbudget.example.com {\n', `\n${site} {\n`);
	const local = replaceOnce(named, '# tls internal\n', 'tls internal\n');
	if (site !== LAN) return local;
	return replaceOnce(
		local,
		'# {\n# \tdefault_sni 192.168.1.42\n# }\n',
		`{\n\tdefault_sni ${site}\n}\n`
	);
}

const NGINX_CONF = `
server {
	listen 443 ssl;
	ssl_certificate /etc/nginx/conf.d/cert.pem;
	ssl_certificate_key /etc/nginx/conf.d/key.pem;
	location / {
		proxy_pass http://budgetpilot:3000;
		proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
	}
}
`;

export class Install {
	readonly folder = mkdtempSync(path.join(tmpdir(), 'budgetpilot-install-'));
	readonly access: Access;
	bootstrapToken = '';
	private nginx = `${path.basename(this.folder)}-nginx`.toLowerCase();

	constructor(
		readonly accessName: string,
		readonly database: Database
	) {
		this.access = ACCESSES[accessName];
	}

	private run(command: string, args: string[], env: Record<string, string> = {}): string {
		// Only what a shell needs: a DATABASE_URL or an ORIGIN of this shell would win over .env.
		const { PATH = '', HOME = '', DOCKER_HOST, DOCKER_CONFIG } = process.env;
		return execFileSync(command, args, {
			cwd: this.folder,
			encoding: 'utf8',
			maxBuffer: 64 * 1024 * 1024,
			stdio: ['ignore', 'pipe', 'pipe'],
			env: {
				PATH,
				HOME,
				...(DOCKER_HOST && { DOCKER_HOST }),
				...(DOCKER_CONFIG && { DOCKER_CONFIG }),
				...env
			}
		});
	}

	/** Follows the guide up to « docker compose up -d ». */
	start(): void {
		refuseToTouchAnotherInstall();
		const files = ['docker-compose.prebuilt.yml'];
		const { overlay } = DATABASES[this.database];
		if (overlay) files.push(overlay);
		if (this.access.proxy === 'caddy') files.push('docker-compose.proxy.yml');
		for (const file of files) copyFileSync(file, path.join(this.folder, file));

		const env = readEnv(this.writeEnv());
		this.bootstrapToken = env.BOOTSTRAP_TOKEN;
		const lines = {
			...env,
			APP_PORT: String(APP_PORT),
			COMPOSE_FILE: files.join(':'),
			// The prices and rates a real instance would fetch are not what this tests.
			BP_EXCHANGE_RATES: 'off',
			...(overlay && { DATABASE_PASSWORD: 'install-test-only' }),
			...(this.accessName !== 'localhost' && { ORIGIN: this.access.url }),
			...(this.access.publicInstance === false && { PUBLIC_INSTANCE: 'false' }),
			// Documented for a host without IPv6.
			...(!existsSync('/proc/net/if_inet6') && { BP_PROXY_IPV6: 'false' })
		};
		writeFileSync(
			path.join(this.folder, '.env'),
			Object.entries(lines)
				.map(([name, value]) => `${name}=${value}\n`)
				.join('')
		);
		if (this.access.proxy === 'caddy')
			writeFileSync(
				path.join(this.folder, 'Caddyfile'),
				caddyfile(new URL(this.access.url).hostname)
			);

		this.run('docker', ['compose', 'up', '-d']);
		if (this.access.proxy === 'nginx') this.startNginx();
	}

	private writeEnv(): string {
		// No lookup: the block then takes the version from the shell, as it says it does.
		const bin = path.join(this.folder, 'bin');
		mkdirSync(bin);
		writeFileSync(path.join(bin, 'curl'), '#!/bin/sh\nexit 22\n');
		chmodSync(path.join(bin, 'curl'), 0o755);
		this.run('bash', ['-c', documentedEnvBlock()], {
			PATH: `${bin}:${process.env.PATH}`,
			BUDGETPILOT_VERSION: TAG
		});
		return readFileSync(path.join(this.folder, '.env'), 'utf8');
	}

	private startNginx(): void {
		const conf = path.join(this.folder, 'nginx');
		mkdirSync(conf);
		writeFileSync(path.join(conf, 'default.conf'), NGINX_CONF);
		// prettier-ignore
		this.run('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2',
			'-subj', '/CN=install-test', '-addext', `subjectAltName=IP:${LAN}`,
			'-keyout', path.join(conf, 'key.pem'), '-out', path.join(conf, 'cert.pem')]);
		// prettier-ignore
		this.run('docker', ['run', '-d', '--name', this.nginx,
			'--network', `${path.basename(this.folder).toLowerCase()}_default`,
			'-p', `${PROXY_TLS_PORT}:443`, '-v', `${conf}:/etc/nginx/conf.d:ro`, 'nginx:alpine']);
	}

	logs(): string {
		return this.run('docker', ['compose', 'logs', '--no-color', '--no-log-prefix']);
	}

	appLogs(): string {
		return this.run('docker', ['compose', 'logs', '--no-color', '--no-log-prefix', 'budgetpilot']);
	}

	/** Removes what `start` made: the folder is this test's own, and so is the project it names. */
	stop(): void {
		if (this.access.proxy === 'nginx') {
			try {
				this.run('docker', ['rm', '-f', this.nginx]);
			} catch {
				// Never started.
			}
		}
		if (existsSync(path.join(this.folder, '.env')))
			this.run('docker', ['compose', 'down', '--volumes', '--timeout', '2']);
		rmSync(this.folder, { recursive: true, force: true });
	}
}

function readEnv(text: string): Record<string, string> {
	return Object.fromEntries(
		text
			.split('\n')
			.filter((line) => line.includes('='))
			.map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)])
	);
}

/** The Compose files name their containers, so a real instance on this machine has the same ones. */
function refuseToTouchAnotherInstall(): void {
	const names = execFileSync('docker', ['ps', '-a', '--format', '{{.Names}}'], { encoding: 'utf8' })
		.split('\n')
		.filter((name) => /^budgetpilot(_caddy|_postgres|_mariadb)?$/.test(name));
	if (names.length)
		throw new Error(
			`This machine already has ${names.join(', ')}. Run the install tests where BudgetPilot is not installed.`
		);
}

/** Gives the image under test the name the Compose files pull. */
export function nameImage(): void {
	if (!IMAGE) throw new Error('Set INSTALL_IMAGE to the image to test.');
	execFileSync('docker', ['tag', IMAGE, `ghcr.io/nonohm/budgetpilot:${TAG}`]);
}
