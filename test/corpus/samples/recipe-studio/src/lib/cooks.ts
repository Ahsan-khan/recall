import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { prisma } from './db';
import { UNIT_SYSTEMS, type UnitSystem } from './recipes/types';

const SESSION_COOKIE = 'rs_session';

/** Diet settings from the cook's settings page. Stored as JSON on the user row. */
export const dietPreferencesSchema = z.object({
  style: z.enum(['none', 'vegetarian', 'vegan', 'pescatarian']).default('none'),
  avoid: z.array(z.string()).default([]),
  allergies: z.array(z.string()).default([]),
  notes: z.string().nullable().default(null),
});

export type DietPreferences = z.infer<typeof dietPreferencesSchema>;

/** What Recipe Studio knows about a cook. */
export interface CookProfile {
  id: string;
  displayName: string;
  householdSize: number;
  unitSystem: UnitSystem;
  diet: DietPreferences;
}

/**
 * The signed-in cook's id. Sends the visitor to the sign-in page when there is no valid session.
 * @returns the cook's user id
 */
export async function requireCookId(): Promise<string> {
  const sessionId = (await cookies()).get(SESSION_COOKIE)?.value;
  const session = sessionId
    ? await prisma.session.findUnique({ where: { id: sessionId }, select: { userId: true, expiresAt: true } })
    : null;
  if (!session || session.expiresAt < new Date()) {
    redirect('/sign-in');
  }
  return session.userId;
}

/**
 * Loads a cook's profile and settings.
 * @param cookId the cook's user id
 * @returns the profile, with defaults for any setting the cook never changed
 */
export async function getCookProfile(cookId: string): Promise<CookProfile> {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: cookId } });
  return {
    id: user.id,
    displayName: user.displayName,
    householdSize: user.householdSize,
    unitSystem: z.enum(UNIT_SYSTEMS).catch('us').parse(user.unitSystem),
    diet: dietPreferencesSchema.parse(user.diet ?? {}),
  };
}
