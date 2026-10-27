package main

import (
	"context"
	"log"
	"net/http"

	"github.com/openai/openai-go"
)

const summarySystem = "You summarize a personal note in three short bullet points. Keep names and dates exactly as written."

func summarize(ctx context.Context, client openai.Client, note string) (string, error) {
	resp, err := client.Chat.Completions.New(ctx, openai.ChatCompletionNewParams{
		Model: openai.ChatModelGPT4o,
		Messages: []openai.ChatCompletionMessageParamUnion{
			openai.SystemMessage(summarySystem),
			openai.UserMessage(note),
		},
	})
	if err != nil {
		return "", err
	}
	return resp.Choices[0].Message.Content, nil
}

func main() {
	http.HandleFunc("/summarize", handleSummarize)
	log.Fatal(http.ListenAndServe(":8080", nil))
}
