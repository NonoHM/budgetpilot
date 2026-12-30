import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer as createTlsServer, TLSSocket } from 'node:tls';

/**
 * A mail server that speaks just enough SMTP to be sent to, on a real socket with real TLS: what is
 * under test is what the library does with the options it is given, which a mocked library would hide.
 */

/** A certificate for `localhost` made for this run, so no key is kept in the repository. */
export function makeCertificate(): { key: string; cert: string } {
	const folder = mkdtempSync(join(tmpdir(), 'bp-smtp-'));
	try {
		const [key, cert] = [join(folder, 'key.pem'), join(folder, 'cert.pem')];
		execFileSync(
			'openssl',
			[
				...['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes'],
				...['-keyout', key, '-out', cert, '-days', '2', '-subj', '/CN=localhost'],
				...['-addext', 'subjectAltName=DNS:localhost']
			],
			{ stdio: 'ignore' }
		);
		return { key: readFileSync(key, 'utf8'), cert: readFileSync(cert, 'utf8') };
	} finally {
		rmSync(folder, { recursive: true });
	}
}

export interface SmtpScript {
	/** TLS from the first byte, instead of STARTTLS. */
	implicit?: boolean;
	/** False: a server, or somebody on the way, that does not offer STARTTLS. */
	offersStartTls?: boolean;
	/** False: a server that does not say it takes a sign-in. */
	offersAuth?: boolean;
	/** Hangs up in place of answering this command. */
	hangsUpAt?: string;
	/** Does what this command asks, then hangs up in place of saying so. */
	answersLostAt?: string;
	/** The answer to a command, by its first word, in place of the accepting one. `''`: silence. */
	answers?: Record<string, string>;
	/** One byte now and then, for ever: never silent, and never done. */
	drips?: boolean;
}

export interface SmtpServer {
	port: number;
	/** Every command received, with whether it came through TLS. */
	commands: { line: string; encrypted: boolean }[];
	/** The messages accepted, headers and body. */
	messages: string[];
	/** Connections still open. */
	open: () => number;
	close: () => Promise<void>;
}

export async function startSmtpServer(
	tls: { key: string; cert: string },
	{
		implicit = false,
		offersStartTls = true,
		offersAuth = true,
		hangsUpAt,
		answersLostAt,
		answers = {},
		drips = false
	}: SmtpScript = {}
): Promise<SmtpServer> {
	const commands: SmtpServer['commands'] = [];
	const messages: string[] = [];
	const sockets = new Set<Socket>();

	function serve(socket: Socket, encrypted: boolean): void {
		let buffer = '';
		let message: string[] | null = null;
		const say = (line: string) => socket.write(`${line}\r\n`);
		const answer = (command: string, usual: string) => {
			if (command === hangsUpAt || command === answersLostAt) return void socket.destroy();
			const line = answers[command] ?? usual;
			if (line) say(line);
		};
		const onData = (chunk: Buffer) => {
			buffer += chunk.toString('latin1');
			for (let end = buffer.indexOf('\r\n'); end !== -1; end = buffer.indexOf('\r\n')) {
				const line = buffer.slice(0, end);
				buffer = buffer.slice(end + 2);
				if (message) {
					if (line !== '.') message.push(line);
					else {
						if (!answers.END && hangsUpAt !== 'END') messages.push(message.join('\r\n'));
						message = null;
						answer('END', '250 kept');
					}
					continue;
				}
				commands.push({ line, encrypted });
				const command = line.split(' ')[0].toUpperCase();
				if (command === 'EHLO') {
					const starts = !encrypted && offersStartTls ? ['250-STARTTLS'] : [];
					for (const part of [
						'250-localhost',
						...starts,
						offersAuth ? '250 AUTH PLAIN LOGIN' : '250 8BITMIME'
					])
						say(part);
				} else if (command === 'STARTTLS' && !answers.STARTTLS) {
					say('220 go');
					socket.removeListener('data', onData);
					const secured = new TLSSocket(socket, { isServer: true, ...tls });
					secured.on('error', () => {});
					serve(secured, true);
					return;
				} else if (command === 'AUTH') answer('AUTH', '235 in');
				else if (command === 'DATA') {
					answer('DATA', '354 go on');
					if (!answers.DATA) message = [];
				} else if (command === 'QUIT') socket.end('221 bye\r\n');
				else answer(command, '250 ok');
			}
		};
		socket.on('data', onData);
	}

	function accept(socket: Socket): void {
		sockets.add(socket);
		socket.on('close', () => sockets.delete(socket));
		socket.on('error', () => {});
		if (drips) {
			const timer = setInterval(() => socket.write('2'), 20);
			socket.on('close', () => clearInterval(timer));
			return;
		}
		if (answers.GREETING === '') return;
		socket.write(`${answers.GREETING ?? '220 localhost'}\r\n`);
		serve(socket, implicit);
	}

	const server: Server = implicit ? createTlsServer(tls, accept) : createServer(accept);
	server.on('tlsClientError', () => {});
	await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
	return {
		port: (server.address() as AddressInfo).port,
		commands,
		messages,
		open: () => sockets.size,
		close: () =>
			new Promise((done) => {
				for (const socket of sockets) socket.destroy();
				server.close(() => done());
			})
	};
}
