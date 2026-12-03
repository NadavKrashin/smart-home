# Hub setup: Home Assistant OS on the Mac mini

One-time steps, done by hand on the Mac mini (Apple silicon). They follow the
official guide, https://www.home-assistant.io/installation/macos/ (read
3 Dec 2026, Home Assistant OS 18.4). If the guide has changed, it wins.

## A. Prepare the Mac mini

1. Connect the Mac mini to the router with an Ethernet cable if you can.
   Wi-Fi works, but a cable is more reliable for a hub.
2. System Settings > Energy: turn on **Prevent automatic sleeping when the
   display is off**, **Wake for network access** and **Start up automatically
   after a power failure**.
3. System Settings > Users & Groups > **Automatically log in as**: your user.
   The VM starts at login (step 13), so after a power cut the Mac must log in
   by itself. (If FileVault is on, macOS doesn't offer this. Then someone
   has to log in after every power cut.)

## B. Create the virtual machine

4. Download VirtualBox for **macOS / Apple Silicon hosts** from
   https://www.virtualbox.org/wiki/Downloads and install it. If macOS asks to
   allow a system extension: System Settings > Privacy & Security > Allow,
   then restart.
5. Download the Home Assistant image:
   https://github.com/home-assistant/operating-system/releases/download/18.4/haos_generic-aarch64-18.4.vdi.zip
   Double-click it to unzip. Move the `.vdi` file to a folder it can stay in
   for good, for example `~/HomeAssistant/`. The VM runs from this file, so
   don't delete it.
6. Open VirtualBox > **New**:
   - Name: `Home Assistant`
   - ISO Image: leave empty
   - OS: **Linux**, Distribution: **Oracle Linux**, Version: **Oracle Linux
     (ARM 64-bit)**
   - Base Memory: **2048 MB**, CPUs: **2** (the minimum; more is fine)
   - **Use EFI**: checked (Home Assistant won't boot without it)
   - Hard disk: **Do not add a virtual hard disk** (click Continue if warned)
   - Finish.
7. Select the VM > **Settings > Storage**. Next to the controller
   (**VirtioSCSI** or **SATA**), click the **Add hard disk** icon > **Add**,
   choose the `.vdi` from step 5 > **Choose**.
8. **Settings > Network**, Adapter 1: Attached to **Bridged Adapter**, Name:
   the Mac's Ethernet adapter (or Wi-Fi if there is no cable). OK.

## C. First start

9. Start the VM. Give it 5 to 10 minutes the first time.
10. On the Mac, open http://homeassistant.local:8123 (if that doesn't load,
    try http://homeassistant:8123). The page shows a progress screen while
    Home Assistant prepares itself.
11. Onboarding: create your account with the name **Nadav** (the routines
    follow `person.nadav`, which Home Assistant names after it). This is the
    admin user; use a strong password. Set the home location to the apartment (sunset routines need
    it), time zone **Asia/Jerusalem**, metric units. Skip any devices it
    finds for now; they get paired later, in plan order.
12. Settings > System > Network: note the IPv4 address. In the router's admin
    page, reserve that address for this device (often called **DHCP
    reservation** or **static lease**) so it never changes. `make deploy` will
    read it from a git-ignored `.env` file, never from the repo.

## D. Start the VM with the Mac

13. In Terminal on the Mac mini, create a login item that starts the VM in the
    background:

    ```sh
    mkdir -p ~/Library/LaunchAgents
    cat > ~/Library/LaunchAgents/local.homeassistant.vm.plist <<'EOF'
    <?xml version="1.0" encoding="UTF-8"?>
    <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
    <plist version="1.0">
    <dict>
      <key>Label</key><string>local.homeassistant.vm</string>
      <key>ProgramArguments</key>
      <array>
        <string>/Applications/VirtualBox.app/Contents/MacOS/VBoxManage</string>
        <string>startvm</string>
        <string>Home Assistant</string>
        <string>--type</string>
        <string>headless</string>
      </array>
      <key>RunAtLoad</key><true/>
    </dict>
    </plist>
    EOF
    ```

14. Test it: in Home Assistant, Settings > System > (power icon, top right) >
    **Shut down system**. Wait until VirtualBox shows the VM as powered off,
    then restart the Mac. After it logs in, http://homeassistant.local:8123
    should come back within a few minutes without opening VirtualBox.

Before you restart the Mac by hand, shut Home Assistant down first (as in
step 14). macOS updates restart it anyway; Home Assistant copes, and the app
reconnects.

## E. SSH, for `make deploy`

15. In Home Assistant: your profile (bottom left) > turn on **Advanced mode**.
16. Settings > Add-ons > **Add-on store** > **Terminal & SSH** (the official
    one) > Install. Turn on **Start on boot**.
17. On your laptop, print your public SSH key: `cat ~/.ssh/id_ed25519.pub`
    (if there is none, create one: `ssh-keygen -t ed25519`).
18. In the add-on's **Configuration** tab: paste the key under
    `authorized_keys`, leave `password` empty. Under **Network**, set the port
    to `22`. Save, then **Start**.
19. Test from the laptop: `ssh root@homeassistant.local "ha core info"`. It
    should print the Home Assistant version.

Tailscale (remote access) and HACS (Home Front Command alerts, Adaptive
Lighting) come next, with `make deploy`.
