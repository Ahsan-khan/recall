// Rewrites a note in a clearer style with Claude.
using System;
using System.Threading.Tasks;
using Anthropic;
using Anthropic.Models.Messages;

namespace Fernleaf.Notes.Desktop;

public sealed class Rewriter
{
    private const string System = "You rewrite a personal note so it is clear and easy to scan. Keep every fact.";
    private readonly AnthropicClient _client = new();

    public async Task<string> RewriteAsync(string note)
    {
        var message = await _client.Messages.Create(new MessageCreateParams
        {
            Model = "claude-opus-5-5",
            MaxTokens = 800,
            System = System,
            Messages = [new() { Role = Role.User, Content = note }],
        });
        return message.Content[0].Text;
    }
}
