import { ImportRecipeForm } from '@/components/import-form';
import { requireCookId } from '@/lib/cooks';
import { listRecipes } from '@/lib/recipes/repository';
import { formatMinutes } from '@/lib/recipes/units';

export default async function HomePage() {
  const cookId = await requireCookId();
  const recipes = await listRecipes(cookId);

  return (
    <>
      <h1>Your recipes</h1>
      <ImportRecipeForm />
      {recipes.length === 0 ? (
        <p className="empty">Paste a link to any recipe page, and it lands here as a clean recipe card.</p>
      ) : (
        <ul className="recipe-list">
          {recipes.map((recipe) => (
            <li key={recipe.id} className="recipe-card">
              <h2>{recipe.title}</h2>
              {recipe.isVegetarian && <span className="badge">Vegetarian</span>}
              {recipe.intro && <p>{recipe.intro}</p>}
              {recipe.totalMinutes !== null && <p className="recipe-time">{formatMinutes(recipe.totalMinutes)}</p>}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
