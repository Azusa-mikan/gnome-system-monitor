UUID := system-monitor@azusa-mikan.github.com
SCHEMA := schemas/org.gnome.shell.extensions.azusa-mikan.system-monitor.gschema.xml
BUNDLE := $(UUID).shell-extension.zip

.PHONY: pack install uninstall clean dev reload-css

pack:
	gnome-extensions pack --force --extra-source=icons --extra-source=indicatorOrder.js --extra-source=LICENSE --schema=$(SCHEMA) .

install: pack
	gnome-extensions install --force $(BUNDLE)

dev: install
	$(MAKE) clean
	dbus-run-session -- gnome-shell --devkit --wayland $(if $(DEVKIT_ARGS),--devkit-args="$(DEVKIT_ARGS)")

reload-css: install
	$(MAKE) clean
	gnome-extensions disable $(UUID) || true
	gnome-extensions enable $(UUID)

uninstall:
	gnome-extensions uninstall $(UUID)

clean:
	rm -f $(BUNDLE) schemas/gschemas.compiled
