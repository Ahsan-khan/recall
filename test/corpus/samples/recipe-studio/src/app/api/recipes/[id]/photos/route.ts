import { put } from '@vercel/blob';
import { NextResponse } from 'next/server';
import { requireCookId } from '@/lib/cooks';
import { writePhotoAltText } from '@/lib/recipes/photo-alt-text';
import { addRecipePhoto, getRecipe } from '@/lib/recipes/repository';

export const maxDuration = 30;

const MAX_PHOTO_BYTES = 8 * 1024 * 1024;
const PHOTO_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

/**
 * Uploads a photo for a recipe and writes its alt text.
 * @param request multipart form data with "photo" and an optional "caption"
 * @param context the recipe id from the URL
 * @returns 201 with the photo's id, URL and alt text
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const cookId = await requireCookId();
  const { id } = await params;
  const recipe = await getRecipe(id);
  if (!recipe || recipe.cookId !== cookId) {
    return NextResponse.json({ error: 'Recipe not found.' }, { status: 404 });
  }

  const form = await request.formData();
  const file = form.get('photo');
  const caption = form.get('caption');
  if (!(file instanceof File) || !PHOTO_TYPES.has(file.type)) {
    return NextResponse.json({ error: 'Choose a JPEG, PNG or WebP photo.' }, { status: 400 });
  }
  if (file.size > MAX_PHOTO_BYTES) {
    return NextResponse.json({ error: 'Photos can be up to 8 MB.' }, { status: 413 });
  }

  const blob = await put(`recipes/${recipe.id}/${crypto.randomUUID()}`, file, {
    access: 'public',
    contentType: file.type,
  });
  const photo = await addRecipePhoto({
    recipeId: recipe.id,
    url: blob.url,
    caption: typeof caption === 'string' && caption.trim() ? caption.trim() : null,
  });
  const altText = await writePhotoAltText(photo.id);
  return NextResponse.json({ id: photo.id, url: photo.url, altText }, { status: 201 });
}
