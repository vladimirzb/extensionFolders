# Global options may precede the command, and a folder can have the same name as a command.
function __ef_using
    set -l commands $argv
    argparse -s h/help json dry-run workspace= -- (commandline -opc)[2..] 2>/dev/null; or return 1
    if set -q argv[1]
        contains -- $argv[1] $commands
    else
        not set -q commands[1]
    end
end

function __ef_candidates -a kind
    set -l tokens (commandline -xpc 2>/dev/null; or commandline -opc)
    argparse -i workspace= -- $tokens[2..] 2>/dev/null; or return
    ~/.extension-folders/bin/ef __complete $kind $_flag_workspace 2>/dev/null
end

complete -c ef -f
complete -c ef -n __ef_using -a list -d 'List folders, extensions and presets'
complete -c ef -n __ef_using -a status -d 'Show checked folders and paused extensions'
complete -c ef -n __ef_using -a search -d 'Search the VS Code Marketplace'
complete -c ef -n __ef_using -a info -d 'Show Marketplace details and installed status'
complete -c ef -n __ef_using -a create -d 'Create a folder'
complete -c ef -n __ef_using -a add -d 'Add installed extensions to a folder'
complete -c ef -n __ef_using -a install -d 'Install missing extensions'
complete -c ef -n __ef_using -a activate -d 'Replace checked folders'
complete -c ef -n __ef_using -a enable -d 'Keep current checks and add folders'
complete -c ef -n __ef_using -a restore -d 'Check all folders and restore paused extensions'
complete -c ef -n __ef_using -a undo -d 'Undo the last switch'
complete -c ef -n __ef_using -a help -d 'Show usage'

complete -c ef -s h -l help -d 'Show usage'
complete -c ef -l json -d 'Print JSON'
complete -c ef -l workspace -rF -d 'Target an open folder or workspace file'
complete -c ef -n '__ef_using create add install activate enable restore undo' -l dry-run -d 'Preview changes'
complete -c ef -n '__ef_using search' -l sort -x -a 'relevance installs rating updated' -d 'Order search results'
complete -c ef -n '__ef_using search' -l min-rating -x -d 'Minimum star rating from 0 to 5'
complete -c ef -n '__ef_using search' -l verified -d 'Only publishers with a verified domain'
complete -c ef -n '__ef_using create' -l parent -x -a '(__ef_candidates folders)' -d 'Parent folder'
complete -c ef -n '__ef_using add install' -l folder -x -a '(__ef_candidates folders)' -d 'Destination folder'
complete -c ef -n '__ef_using activate enable' -a '(__ef_candidates selections)'
complete -c ef -n '__ef_using add info' -a '(__ef_candidates extensions)'
