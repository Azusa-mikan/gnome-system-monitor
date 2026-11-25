UUID := system-monitor@azusa-mikan.github.com
SCHEMA := schemas/org.gnome.shell.extensions.azusa-mikan.system-monitor.gschema.xml
BUNDLE := $(UUID).shell-extension.zip

.PHONY: pack install uninstall clean

pack:
	gnome-extensions pack --force --extra-source=icons --extra-source=LICENSE --schema=$(SCHEMA) .

install: pack
	gnome-extensions install --force $(BUNDLE)

uninstall:
	gnome-extensions uninstall $(UUID)

clean:
	rm -f $(BUNDLE) schemas/gschemas.compiled
