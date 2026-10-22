import type { Metadata } from 'next';
import { MealPlanChat } from '@/components/meal-plan-chat';
import { getCookProfile, requireCookId } from '@/lib/cooks';

export const metadata: Metadata = { title: 'Plan the week · Recipe Studio' };

export default async function PlanPage() {
  const cook = await getCookProfile(await requireCookId());

  return (
    <>
      <h1>Plan the week</h1>
      <MealPlanChat firstName={cook.displayName.split(' ')[0]} />
    </>
  );
}
