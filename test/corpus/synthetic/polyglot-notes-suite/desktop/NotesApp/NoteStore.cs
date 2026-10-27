using System.Collections.Generic;

namespace Fernleaf.Notes.Desktop;

public sealed class NoteStore
{
    private readonly List<string> _notes = new();
    public void Add(string note) => _notes.Add(note);
    public IReadOnlyList<string> All => _notes;
}
