<template>
  <ul>
    <li v-for="note in notes" :key="note.id">{{ note.title }}</li>
  </ul>
</template>

<script setup lang="ts">
defineProps<{ notes: { id: string; title: string }[] }>();
</script>
