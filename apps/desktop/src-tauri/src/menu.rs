//! The menu bar: the page's menus, from its command catalog, with the app's own items around them. Each window's page sends
//! its own; on macOS the menu bar shows those of the window in front.

use serde_json::Value;
use tauri::menu::{
    AboutMetadata, CheckMenuItem, CheckMenuItemBuilder, IsMenuItem, Menu, MenuItemBuilder,
    PredefinedMenuItem, SubmenuBuilder,
};
use tauri::{AppHandle, Wry};

/// Items the app handles itself. A command of the page starts with its window's label instead.
pub const QUIT: &str = "app:quit";
pub const CHECK_UPDATES: &str = "app:check-updates";
pub const AUTO_UPDATES: &str = "app:auto-updates";
pub const MINIMIZE: &str = "app:minimize";

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Role {
    Cut,
    Copy,
    Paste,
    About,
    Services,
    Hide,
    HideOthers,
    ShowAll,
    Minimize,
    Zoom,
    BringAllToFront,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Item {
    Separator,
    Role(Role),
    Command { id: String, label: String, accelerator: Option<String>, enabled: bool, checked: Option<bool> },
    Menu { label: String, items: Vec<Item> },
}

fn own(id: &str, label: &str, accelerator: Option<&str>) -> Item {
    Item::Command {
        id: id.into(),
        label: label.into(),
        accelerator: accelerator.map(Into::into),
        enabled: true,
        checked: None,
    }
}

/// What the page's roles stand for: the clipboard, so a note gets real cut, copy and paste events, and the Window menu.
/// No other role is taken.
fn page_role(name: &str) -> Option<Item> {
    Some(match name {
        "cut" => Item::Role(Role::Cut),
        "copy" => Item::Role(Role::Copy),
        "paste" => Item::Role(Role::Paste),
        "minimize" => own(MINIMIZE, "Minimize", Some("Ctrl+M")),
        "windowMenu" => Item::Menu {
            label: "Window".into(),
            items: vec![
                Item::Role(Role::Minimize),
                Item::Role(Role::Zoom),
                Item::Separator,
                Item::Role(Role::BringAllToFront),
            ],
        },
        _ => return None,
    })
}

/// The page writes two keys by names that the system's menus don't know.
fn accelerator(page: &str) -> String {
    match page.rsplit_once('+') {
        Some((modifiers, "Return")) => format!("{modifiers}+Enter"),
        Some((modifiers, "Plus")) => format!("{modifiers}+="),
        _ => page.into(),
    }
}

/// One item of the page's menus, for the window called `window`. Anything that isn't well formed is left out.
fn page_item(item: &Value, window: &str) -> Option<Item> {
    if item["type"] == "separator" {
        return Some(Item::Separator);
    }
    if let Some(role) = item.get("role") {
        return page_role(role.as_str()?);
    }
    let label = item["label"].as_str()?.to_string();
    if let Some(items) = item.get("submenu") {
        return Some(Item::Menu { label, items: page_items(items.as_array()?, window) });
    }
    Some(Item::Command {
        id: format!("{window}:{}", item["command"].as_str()?),
        label,
        accelerator: item["accelerator"].as_str().map(accelerator),
        enabled: item["enabled"] != false,
        checked: (item["type"] == "checkbox").then(|| item["checked"] == true),
    })
}

pub fn page_items(items: &[Value], window: &str) -> Vec<Item> {
    items.iter().filter_map(|item| page_item(item, window)).collect()
}

/// The app's own items around the page's menus: the app menu on macOS, and Check for Updates… at the end of Help
/// elsewhere. There the daily check has an item of its own (`auto_updates` is its tick), since the system's dialogs can't
/// hold a checkbox.
pub fn with_app_items(mut menus: Vec<Item>, mac: bool, auto_updates: bool) -> Vec<Item> {
    use Item::{Role as R, Separator};
    let updates = own(CHECK_UPDATES, "Check for Updates…", None);
    if mac {
        let items = vec![
            R(Role::About),
            updates,
            Separator,
            R(Role::Services),
            Separator,
            R(Role::Hide),
            R(Role::HideOthers),
            R(Role::ShowAll),
            Separator,
            own(QUIT, "Quit Puffinote", Some("CmdOrCtrl+Q")),
        ];
        menus.insert(0, Item::Menu { label: "Puffinote".into(), items });
        return menus;
    }
    let automatic = Item::Command {
        id: AUTO_UPDATES.into(),
        label: "Check for Updates Automatically".into(),
        accelerator: None,
        enabled: true,
        checked: Some(auto_updates),
    };
    let help = menus.iter_mut().find_map(|menu| match menu {
        Item::Menu { label, items } if label == "Help" => Some(items),
        _ => None,
    });
    match help {
        Some(items) => items.extend([Separator, updates, automatic]),
        None => menus.push(Item::Menu { label: "Help".into(), items: vec![updates, automatic] }),
    }
    menus
}

/// A label as the system's menus want it, where a single `&` marks the next letter as the key to press.
fn escaped(label: &str) -> String {
    label.replace('&', "&&")
}

fn build_role(app: &AppHandle, role: Role) -> tauri::Result<Box<dyn IsMenuItem<Wry>>> {
    let about = AboutMetadata {
        name: Some("Puffinote".into()),
        version: Some(app.package_info().version.to_string()),
        ..Default::default()
    };
    Ok(Box::new(match role {
        Role::Cut => PredefinedMenuItem::cut(app, None)?,
        Role::Copy => PredefinedMenuItem::copy(app, None)?,
        Role::Paste => PredefinedMenuItem::paste(app, None)?,
        Role::About => PredefinedMenuItem::about(app, Some("About Puffinote"), Some(about))?,
        Role::Services => PredefinedMenuItem::services(app, None)?,
        Role::Hide => PredefinedMenuItem::hide(app, Some("Hide Puffinote"))?,
        Role::HideOthers => PredefinedMenuItem::hide_others(app, None)?,
        Role::ShowAll => PredefinedMenuItem::show_all(app, None)?,
        Role::Minimize => PredefinedMenuItem::minimize(app, None)?,
        Role::Zoom => PredefinedMenuItem::maximize(app, Some("Zoom"))?,
        Role::BringAllToFront => PredefinedMenuItem::bring_all_to_front(app, None)?,
    }))
}

fn build_item(app: &AppHandle, item: &Item) -> tauri::Result<Box<dyn IsMenuItem<Wry>>> {
    Ok(match item {
        Item::Separator => Box::new(PredefinedMenuItem::separator(app)?),
        Item::Role(role) => build_role(app, *role)?,
        Item::Command { id, label, accelerator, enabled, checked: None } => {
            let builder = || MenuItemBuilder::with_id(id, escaped(label)).enabled(*enabled);
            match accelerator.as_ref().map(|keys| builder().accelerator(keys).build(app)) {
                Some(Ok(item)) => Box::new(item),
                // The page still hears the key; only the menu doesn't show it.
                Some(Err(e)) => {
                    eprintln!("The menu can’t show the keys of {id}: {e}");
                    Box::new(builder().build(app)?)
                }
                None => Box::new(builder().build(app)?),
            }
        }
        Item::Command { id, label, accelerator, enabled, checked: Some(on) } => {
            let builder = || CheckMenuItemBuilder::with_id(id, escaped(label)).enabled(*enabled).checked(*on);
            match accelerator.as_ref().map(|keys| builder().accelerator(keys).build(app)) {
                Some(Ok(item)) => Box::new(item),
                Some(Err(e)) => {
                    eprintln!("The menu can’t show the keys of {id}: {e}");
                    Box::new(builder().build(app)?)
                }
                None => Box::new(builder().build(app)?),
            }
        }
        Item::Menu { label, items } => {
            let built = items.iter().map(|i| build_item(app, i)).collect::<tauri::Result<Vec<_>>>()?;
            let refs: Vec<&dyn IsMenuItem<Wry>> = built.iter().map(AsRef::as_ref).collect();
            let menu = SubmenuBuilder::new(app, escaped(label)).items(&refs).build()?;
            #[cfg(target_os = "macos")]
            match label.as_str() {
                "Window" => menu.set_as_windows_menu_for_nsapp()?,
                "Help" => menu.set_as_help_menu_for_nsapp()?,
                _ => {}
            }
            Box::new(menu)
        }
    })
}

pub fn build(app: &AppHandle, menus: &[Item]) -> tauri::Result<Menu<Wry>> {
    let built = menus.iter().map(|i| build_item(app, i)).collect::<tauri::Result<Vec<_>>>()?;
    let refs: Vec<&dyn IsMenuItem<Wry>> = built.iter().map(AsRef::as_ref).collect();
    Menu::with_items(app, &refs)
}

/// The item with a tick that runs `id`, if `menu` has one.
pub fn checkbox(menu: &Menu<Wry>, id: &str) -> Option<CheckMenuItem<Wry>> {
    let menus = menu.items().ok()?;
    menus.iter().filter_map(|m| m.as_submenu()).find_map(|m| m.get(id))?.as_check_menuitem().cloned()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn labels(item: &Item) -> Vec<String> {
        let Item::Menu { items, .. } = item else { panic!("not a menu") };
        items
            .iter()
            .map(|i| match i {
                Item::Separator => "-".into(),
                Item::Role(role) => format!("{role:?}"),
                Item::Command { label, .. } | Item::Menu { label, .. } => label.clone(),
            })
            .collect()
    }

    fn page(mac: bool) -> Vec<Item> {
        let window = if mac {
            json!({ "role": "windowMenu" })
        } else {
            json!({ "label": "Window", "submenu": [{ "role": "minimize" }] })
        };
        let menus = json!([
            { "label": "File", "submenu": [
                { "label": "New Note", "command": "shell.newNote", "accelerator": "CmdOrCtrl+N" },
            ] },
            { "label": "View", "submenu": [
                { "label": "Rich", "command": "view.viewRich", "type": "checkbox", "checked": true, "enabled": false },
            ] },
            window,
            { "label": "Help", "submenu": [{ "label": "Keyboard Shortcuts", "command": "help.shortcuts" }] },
        ]);
        page_items(menus.as_array().unwrap(), "notebook-1")
    }

    fn names(menus: &[Item]) -> Vec<&str> {
        menus.iter().map(|m| if let Item::Menu { label, .. } = m { label.as_str() } else { "" }).collect()
    }

    #[test]
    fn the_mac_menu_bar_has_the_app_menu_and_the_window_menu() {
        let menus = with_app_items(page(true), true, true);
        assert_eq!(names(&menus), ["Puffinote", "File", "View", "Window", "Help"]);
        let app = [
            "About",
            "Check for Updates…",
            "-",
            "Services",
            "-",
            "Hide",
            "HideOthers",
            "ShowAll",
            "-",
            "Quit Puffinote",
        ];
        assert_eq!(labels(&menus[0]), app);
        assert_eq!(labels(&menus[3]), ["Minimize", "Zoom", "-", "BringAllToFront"]);
        assert_eq!(labels(&menus[4]), ["Keyboard Shortcuts"]);
    }

    #[test]
    fn elsewhere_help_ends_with_the_update_check() {
        let menus = with_app_items(page(false), false, true);
        assert_eq!(names(&menus), ["File", "View", "Window", "Help"]);
        assert_eq!(labels(&menus[2]), ["Minimize"]);
        let updates = ["Check for Updates…", "Check for Updates Automatically"];
        assert_eq!(labels(&menus[3]), ["Keyboard Shortcuts", "-", updates[0], updates[1]]);
        let alone = with_app_items(Vec::new(), false, false);
        assert_eq!(labels(&alone[0]), updates);
    }

    #[test]
    fn malformed_items_and_other_roles_are_left_out() {
        let odd = json!([
            null, "text", { "role": "quit" }, { "role": 4 }, { "label": 3 }, { "label": "No command" },
            { "label": "M", "submenu": "x" }, { "role": "copy" },
        ]);
        assert_eq!(page_items(odd.as_array().unwrap(), "w"), [Item::Role(Role::Copy)]);
    }

    #[test]
    fn commands_go_to_their_window_and_never_pass_for_the_apps_own() {
        let item = json!([{ "label": "Odd", "command": "app:quit" }]);
        let items = page_items(item.as_array().unwrap(), "file-2");
        assert!(matches!(&items[0], Item::Command { id, .. } if id == "file-2:app:quit"));
        let Item::Menu { items, .. } = &page(true)[1] else { panic!() };
        assert!(matches!(&items[0], Item::Command { enabled: false, checked: Some(true), .. }));
    }

    #[test]
    fn key_names_are_translated() {
        assert_eq!(accelerator("CmdOrCtrl+Shift+Return"), "CmdOrCtrl+Shift+Enter");
        assert_eq!(accelerator("CmdOrCtrl+Plus"), "CmdOrCtrl+=");
        assert_eq!(accelerator("CmdOrCtrl+,"), "CmdOrCtrl+,");
    }
}
