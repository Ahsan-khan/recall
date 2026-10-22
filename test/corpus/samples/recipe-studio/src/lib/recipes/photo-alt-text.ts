import { generateText } from 'ai';
import { models } from '@/lib/ai';
import { PHOTO_ALT_TEXT_GUIDE } from '@/lib/prompts';
import { getPhotoForAltText, saveAltText } from './repository';

/**
 * Writes alt text for a recipe photo the cook uploaded, and saves it on the photo.
 * @param photoId the uploaded photo
 * @returns the alt text
 */
export async function writePhotoAltText(photoId: string): Promise<string> {
  const photo = await getPhotoForAltText(photoId);

  const { text } = await generateText({
    model: models.vision,
    system: PHOTO_ALT_TEXT_GUIDE,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: `Recipe: ${photo.recipeTitle}\nThe cook's caption: ${photo.caption ?? '(none)'}` },
          { type: 'image', image: new URL(photo.url) },
        ],
      },
    ],
    maxOutputTokens: 120,
  });

  const altText = text.trim().replace(/^"(.*)"$/s, '$1');
  await saveAltText(photoId, altText);
  return altText;
}
