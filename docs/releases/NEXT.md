<!-- Release notes for the next version. Each change is its own line; the release step merges them. -->

### What's new
- Code blocks without typing backticks: "Code block" in the composer's + menu, and after you paste something that looks like code or data (such as a WoW layout or addon export string), a bar offers to put it in a code block. It then arrives exactly as pasted, with a copy button.
- Server owners can make, list and delete incoming webhooks from the command line with `iskra-server webhooks`, also while the server runs. Handy for scripts and for setting up GitHub notifications on a server without opening the app.

### Fixes
- Text with backticks of its own, such as a WoW layout string, no longer breaks into pieces: a code block made with four or more backticks holds it, and the + menu and the paste bar pick the right length.

### Good to know
