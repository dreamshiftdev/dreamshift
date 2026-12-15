---
paths:
  - "web/filetree.ts"
  - "web/filetree.test.ts"
  - "web/css/files-view.css"
  - "server/taskfiles.ts"
  - "server/taskfiles.test.ts"
---

Git marks in the Files tree (`FilesView` in `web/SidePane.tsx`): a changed file has an amber name and an "M" at the end of its row, a new one (untracked or added) green and "N", one in conflict red and "!"; a folder that holds a change has an amber name and a dot, one that holds a conflict a red name and dot (colours `--warn`, `--add`, `--danger`). A deleted file has no row and does not mark its folders (as in VS Code). The pure rules (`markOf`, `marksFrom`, tests `web/filetree.test.ts`): git's two-letter codes fold into M, N, D and C (`UU`, `AA`, `DD` and every code with a `U` are conflicts); `foldersTo` gives the folders to mark. The marks come from `GET /api/tasks/:id/filestatus` (`marksOf` in `server/taskfiles.ts`, same permission and owner checks as `changes`): `git status --porcelain=v1 -z --untracked-files=all` and `git rev-parse --show-prefix`, so a task that works in a subfolder of a repository gets paths from its own folder (changes elsewhere in the repository are left out); at most 5000 files, then `more: true`; a folder that is not a repository gives `repo: false` and no marks. The tree reads them when it opens and on Reload, not live (the same as the Changes tab); the name filter shows the same marks. Web only for now: the iOS and Android apps are not changed.
