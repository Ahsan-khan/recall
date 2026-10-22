import { NextResponse } from 'next/server';
import { requireCookId } from '@/lib/cooks';
import { getRecipe } from '@/lib/recipes/repository';
import { makeVegetarianVersion } from '@/lib/recipes/vegetarian';

export const maxDuration = 60;

/**
 * "Make it vegetarian" on a recipe card: creates the vegetarian version as a new recipe.
 * @param _request unused
 * @param context the recipe id from the URL
 * @returns 201 with the new recipe's id
 */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const cookId = await requireCookId();
  const { id } = await params;
  const recipe = await getRecipe(id);
  if (!recipe || recipe.cookId !== cookId) {
    return NextResponse.json({ error: 'Recipe not found.' }, { status: 404 });
  }
  if (recipe.isVegetarian) {
    return NextResponse.json({ error: 'This recipe is already vegetarian.' }, { status: 409 });
  }

  const variant = await makeVegetarianVersion(recipe.id);
  return NextResponse.json({ recipeId: variant.id }, { status: 201 });
}
