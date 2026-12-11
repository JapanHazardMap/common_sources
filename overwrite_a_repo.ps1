# .\overwrite_a_repo.ps1
# まずはこのファイルをプロジェクトディレクトリに移動させる。
# First, move this file to the project directory.
# カレントディレクトリをこのスクリプトの所在地（即ちプロジェクトディレクトリ）に変更する。
# cd C:\Users\username\MyProjects\pnpmManagedRT\MyRepos\Closed\TestTopoProject に同じ。
cd $PSScriptRoot
git checkout --orphan temp_clean_branch
git add -A
git commit -m "Clean history snapshot"
git branch -D main
git branch -m main
git push --force origin main
git reflog expire --expire=now --all
git gc --prune=now
