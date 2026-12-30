import { parseBirthDate } from '$lib/domain/birthDate';
import { parsePersonName } from '$lib/domain/personName';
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

/** Writes the three parts together, or none and says which was refused. */
export async function saveProfile(
	userId: string,
	typed: { firstName: string; lastName: string; birthDate: string },
	now: Date
): Promise<'saved' | 'firstName' | 'lastName' | 'birthDate'> {
	const firstName = parsePersonName(typed.firstName);
	if (firstName === false) return 'firstName';
	const lastName = parsePersonName(typed.lastName);
	if (lastName === false) return 'lastName';
	const birthDate = parseBirthDate(typed.birthDate, now);
	if (birthDate === false) return 'birthDate';
	await prisma.user.update({ where: { id: userId }, data: { firstName, lastName, birthDate } });
	return 'saved';
}
