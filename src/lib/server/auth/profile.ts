import { parseBirthDate } from '$lib/domain/birthDate';
import { parsePersonName, PERSON_NAME_MAX } from '$lib/domain/personName';
import * as m from '$lib/paraglide/messages';
import { prisma } from '$lib/server/db';

/** What a member says about themselves (#1905). Each part is optional. */
export interface MemberProfile {
	firstName: string | null;
	lastName: string | null;
	/** Midnight UTC of the day. */
	birthDate: Date | null;
}

export function readProfile(userId: string): Promise<MemberProfile> {
	return prisma.user.findUniqueOrThrow({
		where: { id: userId },
		select: { firstName: true, lastName: true, birthDate: true }
	});
}

export type ProfileField = keyof MemberProfile;
export type TypedProfile = Record<ProfileField, string>;

export function typedProfile(formData: FormData): TypedProfile {
	const text = (name: ProfileField) => {
		const value = formData.get(name);
		return typeof value === 'string' ? value : '';
	};
	return { firstName: text('firstName'), lastName: text('lastName'), birthDate: text('birthDate') };
}

/** The three parts as they are stored, or the first one refused. */
export function parseProfile(typed: TypedProfile, now: Date): MemberProfile | ProfileField {
	const firstName = parsePersonName(typed.firstName);
	if (firstName === false) return 'firstName';
	const lastName = parsePersonName(typed.lastName);
	if (lastName === false) return 'lastName';
	const birthDate = parseBirthDate(typed.birthDate, now);
	if (birthDate === false) return 'birthDate';
	return { firstName, lastName, birthDate };
}

/** What a form gets back to show the refusal under its field. */
export function profileRefusal(profileField: ProfileField) {
	const profileError =
		profileField === 'birthDate'
			? m.profile_error_birth_date()
			: m.profile_error_name({ max: PERSON_NAME_MAX });
	return { profileError, profileField };
}

/** Writes the three parts together, or none and says which was refused. */
export async function saveProfile(
	userId: string,
	typed: TypedProfile,
	now: Date
): Promise<'saved' | ProfileField> {
	const profile = parseProfile(typed, now);
	if (typeof profile === 'string') return profile;
	await prisma.user.update({ where: { id: userId }, data: profile });
	return 'saved';
}
