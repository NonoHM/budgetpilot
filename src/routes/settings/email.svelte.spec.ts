import { page } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../layout.css';
import { amountsHidden, toggleAmounts } from '$lib/money/amountsHidden.svelte';
import { unreachableAnswer } from '$lib/testing/actionAnswers';
import * as m from '$lib/paraglide/messages';
import EmailDialog from '$lib/components/EmailDialog.svelte';

const { invalidateAll } = vi.hoisted(() => ({ invalidateAll: vi.fn(async () => {}) }));
vi.mock('$app/navigation', async () => ({
	...(await import('$lib/testing/navigationStub')),
	invalidateAll
}));

/** #2030: a member's own address, from the one typed to the code it received. */
const NEW = 'paul.new@example.test';

afterEach(() => {
	if (amountsHidden()) toggleAmounts();
	document.cookie = 'bp-amounts=; path=/; max-age=0';
	vi.unstubAllGlobals();
	invalidateAll.mockReset();
});

type Props = {
	byCode?: boolean;
	pending?: string | null;
	asksCode?: boolean;
	linkCode?: string;
};

async function open(props: Props = {}) {
	const onClose = vi.fn();
	const shown = await render(EmailDialog, {
		open: true,
		byCode: true,
		pending: null,
		asksCode: false,
		onClose,
		...props
	});
	return { ...shown, onClose, dialog: page.getByRole('dialog') };
}

/** What the server answers, and what it was sent. */
function answer(body: object) {
	const posted: { action: string; fields: Record<string, unknown> }[] = [];
	vi.stubGlobal('fetch', async (url: URL, init: { body: URLSearchParams }) => {
		posted.push({
			action: new URL(url).search.split('/')[1],
			fields: Object.fromEntries(init.body)
		});
		return new Response(JSON.stringify(body));
	});
	return posted;
}
const success = (data: string) => ({ type: 'success', status: 200, data });
const field = (name: () => string) => page.getByRole('textbox', { name: name(), exact: true });
const press = (name: () => string) =>
	page.getByRole('button', { name: name(), exact: true }).click();

async function typeNew() {
	await field(m.email_change_new).fill(NEW);
	await page.getByLabelText(m.login_password_label(), { exact: true }).fill('secret');
}

describe('a new address', () => {
	it('goes with the password, and its code is asked for next', async () => {
		const posted = answer(success('[{"emailCodeSent":1},true]'));
		const { rerender, onClose } = await open();
		invalidateAll.mockImplementation(async () => void (await rerender({ pending: NEW })));
		await expect.element(field(m.email_change_new)).toHaveFocus();
		await typeNew();
		await press(m.alert_mail_get_code);
		await expect.element(field(m.alert_mail_code)).toHaveFocus();
		expect(posted).toEqual([
			{ action: 'changeEmail', fields: { newEmail: NEW, currentPassword: 'secret' } }
		]);
		expect(onClose).not.toHaveBeenCalled();
	});

	it('is asked for once, until the page has what the answer changed', async () => {
		const posted = answer(success('[{"emailCodeSent":1},true]'));
		await open();
		let loaded = () => {};
		invalidateAll.mockImplementation(() => new Promise<void>((resolve) => (loaded = resolve)));
		await typeNew();
		await press(m.alert_mail_get_code);
		await expect.poll(() => invalidateAll).toHaveBeenCalled();
		document.querySelector<HTMLFormElement>('[role=dialog] form')!.requestSubmit();
		loaded();
		await expect.element(field(m.email_change_new)).toBeVisible();
		expect(posted).toHaveLength(1);
	});

	it('asks for the code of the second factor when it is on', async () => {
		await open({ asksCode: true });
		await expect.element(field(m.settings_delete_confirm_code_label)).toBeVisible();
	});

	it('is saved at once without a mail server', async () => {
		answer(success('[{"emailChanged":1},true]'));
		const { onClose } = await open({ byCode: false });
		await typeNew();
		await press(m.common_save);
		await expect.poll(() => onClose).toHaveBeenCalled();
	});

	it('stays typed when it is refused, or when no answer comes', async () => {
		answer({ type: 'failure', status: 400, data: '[{"emailError":1},"Refusé"]' });
		const { dialog } = await open();
		await typeNew();
		await press(m.alert_mail_get_code);
		await expect.element(dialog.getByRole('alert')).toHaveTextContent('Refusé');
		await expect.element(field(m.email_change_new)).toHaveValue(NEW);

		vi.stubGlobal('fetch', async () => unreachableAnswer());
		await press(m.alert_mail_get_code);
		await expect
			.element(dialog.getByRole('alert'))
			.toHaveTextContent(m.error_generic_description());
		await expect.element(field(m.email_change_new)).toHaveValue(NEW);
	});
});

describe('the address waiting for its code', () => {
	it('opens on its code, and closes once it is confirmed', async () => {
		const posted = answer(success('[{"emailChanged":1},true]'));
		const { onClose } = await open({ pending: NEW });
		await expect.element(field(m.alert_mail_code)).toHaveFocus();
		await field(m.alert_mail_code).fill('123456');
		await press(m.common_confirm);
		await expect.poll(() => onClose).toHaveBeenCalled();
		expect(posted).toEqual([{ action: 'confirmEmail', fields: { emailCode: '123456' } }]);
	});

	it('is confirmed at once by the link of the mail', async () => {
		const posted = answer(success('[{"emailChanged":1},true]'));
		const { onClose } = await open({ pending: NEW, linkCode: '123456' });
		await expect.poll(() => onClose).toHaveBeenCalled();
		expect(posted).toEqual([{ action: 'confirmEmail', fields: { emailCode: '123456' } }]);
	});

	it('shows why the link of the mail was refused, and sends it once', async () => {
		const posted = answer({ type: 'failure', status: 400, data: '[{"emailError":1},"Refusé"]' });
		const { dialog } = await open({ pending: NEW, linkCode: '123456' });
		await expect.element(dialog.getByRole('alert')).toHaveTextContent('Refusé');
		await field(m.alert_mail_code).fill('654321');
		expect(posted).toHaveLength(1);
	});

	it('gets another code with the field left empty', async () => {
		const posted = answer(success('[{"emailCodeSent":1},true]'));
		const { onClose } = await open({ pending: NEW });
		await press(m.alert_mail_resend);
		await expect.element(page.getByText(m.alert_mail_resent())).toBeVisible();
		expect(posted.map(({ action }) => action)).toEqual(['resendEmailCode']);
		expect(onClose).not.toHaveBeenCalled();
	});

	it('is let go by the button that cancels', async () => {
		const posted = answer({ type: 'success', status: 204 });
		const { onClose } = await open({ pending: NEW });
		await press(m.common_cancel);
		await expect.poll(() => onClose).toHaveBeenCalled();
		expect(posted.map(({ action }) => action)).toEqual(['cancelEmail']);
	});

	it('gives way to another one', async () => {
		await open({ pending: NEW });
		await press(m.alert_push_other);
		await expect.element(field(m.email_change_new)).toHaveFocus();
	});

	it('is dots while the member hides their screen, in an error too', async () => {
		toggleAmounts();
		answer({ type: 'failure', status: 400, data: JSON.stringify([{ emailError: 1 }, `${NEW} !`]) });
		const { dialog } = await open({ pending: NEW });
		await expect.element(dialog).toBeVisible();
		expect(document.body.innerHTML).not.toContain(NEW);
		await press(m.alert_mail_resend);
		await expect.element(dialog.getByRole('alert')).toBeVisible();
		expect(document.body.innerHTML).not.toContain(NEW);
	});
});
