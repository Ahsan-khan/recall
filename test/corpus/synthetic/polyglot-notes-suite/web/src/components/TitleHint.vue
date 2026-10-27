<template>
  <button :disabled="busy" @click="suggest">Suggest a title</button>
  <p v-if="title">{{ title }}</p>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import OpenAI from 'openai';

const props = defineProps<{ note: string; apiKey: string }>();
const busy = ref(false);
const title = ref('');

async function suggest() {
  busy.value = true;
  const client = new OpenAI({ apiKey: props.apiKey, dangerouslyAllowBrowser: true });
  const res = await client.chat.completions.create({
    model: 'gpt-5-mini',
    messages: [{ role: 'system', content: 'Suggest a short title for this note.' }, { role: 'user', content: props.note }],
  });
  title.value = res.choices[0].message.content ?? '';
  busy.value = false;
}
</script>
