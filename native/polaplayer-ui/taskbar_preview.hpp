#pragma once

#include <windows.h>
#include <dwmapi.h>
#include <shobjidl.h>
#include <wrl/client.h>

#include "taskbar_cover.hpp"

#include <algorithm>
#include <array>
#include <cstdint>
#include <memory>
#include <type_traits>
#include <utility>

namespace pola {

enum class TaskbarCommand { Previous, PlayPause, Next };

namespace taskbar_preview {

struct DeleteIcon {
    void operator()(HICON icon) const { DestroyIcon(icon); }
};

using taskbar_cover::Bitmap;
using Icon = std::unique_ptr<std::remove_pointer_t<HICON>, DeleteIcon>;
using Microsoft::WRL::ComPtr;

constexpr UINT maxIconSize = 128;

struct Dib {
    Bitmap bitmap;
    std::uint32_t* pixels = nullptr;
    explicit operator bool() const { return bitmap != nullptr; }
};

inline Dib createDib(UINT size) {
    BITMAPINFO info{};
    info.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
    info.bmiHeader.biWidth = static_cast<LONG>(size);
    info.bmiHeader.biHeight = -static_cast<LONG>(size);
    info.bmiHeader.biPlanes = 1;
    info.bmiHeader.biBitCount = 32;
    info.bmiHeader.biCompression = BI_RGB;
    void* pixels = nullptr;
    Bitmap bitmap(CreateDIBSection(nullptr, &info, DIB_RGB_COLORS, &pixels, nullptr, 0));
    if (!bitmap || !pixels) return {};
    return { std::move(bitmap), static_cast<std::uint32_t*>(pixels) };
}

enum class Glyph { Previous, Play, Pause, Next };

inline bool glyphContains(Glyph glyph, double x, double y) {
    if (glyph == Glyph::Pause) {
        return y >= 0.24 && y <= 0.76 &&
            ((x >= 0.27 && x <= 0.42) || (x >= 0.58 && x <= 0.73));
    }
    if (glyph == Glyph::Play) {
        return x >= 0.29 && x <= 0.76 && y >= 0.21 + (x - 0.29) * (0.29 / 0.47)
            && y <= 0.79 - (x - 0.29) * (0.29 / 0.47);
    }
    if (glyph == Glyph::Previous) x = 1.0 - x;
    return (x >= 0.71 && x <= 0.82 && y >= 0.24 && y <= 0.76)
        || (x >= 0.19 && x <= 0.64 && y >= 0.24 + (x - 0.19) * (0.26 / 0.45)
            && y <= 0.76 - (x - 0.19) * (0.26 / 0.45));
}

inline Icon drawGlyph(Glyph glyph, UINT size) {
    if (!size || size > maxIconSize) return {};
    const auto dib = createDib(size);
    if (!dib) return {};
    const double outline = 0.85 / size;
    // Supersampled transport icons use a dark edge for contrast in either shell theme.
    for (UINT y = 0; y < size; ++y) {
        for (UINT x = 0; x < size; ++x) {
            UINT filled = 0, edged = 0;
            for (int sy = 0; sy < 4; ++sy) {
                for (int sx = 0; sx < 4; ++sx) {
                    const double fx = (x + (sx + 0.5) / 4.0) / size;
                    const double fy = (y + (sy + 0.5) / 4.0) / size;
                    if (glyphContains(glyph, fx, fy)) ++filled;
                    else if (glyphContains(glyph, fx + outline, fy) || glyphContains(glyph, fx - outline, fy) ||
                        glyphContains(glyph, fx, fy + outline) || glyphContains(glyph, fx, fy - outline)) ++edged;
                }
            }
            const UINT alpha = (filled * 255 + edged * 230 + 8) / 16;
            const UINT white = (filled * 246 + 8) / 16;
            dib.pixels[y * size + x] = (alpha << 24) | white * 0x010101;
        }
    }
    const std::array<BYTE, maxIconSize * maxIconSize / 8> maskBits{};
    const Bitmap mask(CreateBitmap(size, size, 1, 1, maskBits.data()));
    if (!mask) return {};
    ICONINFO info{};
    info.fIcon = TRUE;
    info.hbmColor = dib.bitmap.get();
    info.hbmMask = mask.get();
    return Icon(CreateIconIndirect(&info));
}

} // namespace taskbar_preview

class TaskbarPreview {
public:
    void attach(HWND window, HINSTANCE instance) {
        window_ = window;
        instance_ = instance;
        taskbarCreated_ = RegisterWindowMessageW(L"TaskbarButtonCreated");
    }

    void detach() {
        destroyCoverTab();
        if (ownsCoverClass_) UnregisterClassW(coverWindowClass, instance_);
        ownsCoverClass_ = false;
        cover_ = {};
        coverTabUnavailable_ = false;
        taskbar_.Reset();
        icons_ = {};
        window_ = nullptr;
        buttonReady_ = false;
        buttonsAdded_ = false;
        toolbarDirty_ = true;
        iconSize_ = 0;
        retryAt_ = 0;
    }

    void setPlayback(bool playing, bool paused, bool chinese) {
        const bool showPause = playing && !paused;
        if (showPause_ != showPause || chinese_ != chinese) toolbarDirty_ = true;
        showPause_ = showPause;
        chinese_ = chinese;
        syncToolbar();
    }

    void setCover(const std::filesystem::path& path) {
        const bool hadCover = bool(cover_);
        cover_ = taskbar_cover::decodeCover(path);
        if (coverTab_) {
            updateCoverTabTitle();
            if (hadCover != bool(cover_) && FAILED(setCoverTabProperties())) {
                abandonCoverTab();
                syncToolbar();
                return;
            }
            DwmInvalidateIconicBitmaps(coverTab_);
        } else if (cover_ && !coverTabUnavailable_) {
            toolbarDirty_ = true;
            syncToolbar();
        }
    }

    template<class Callback>
    bool handle(UINT msg, WPARAM wp, LRESULT& result, Callback&& command) {
        if (!window_) return false;
        if (taskbarCreated_ && msg == taskbarCreated_) {
            destroyCoverTab();
            coverTabUnavailable_ = false;
            buttonReady_ = true;
            buttonsAdded_ = false;
            toolbarDirty_ = true;
            retryAt_ = 0;
            taskbar_.Reset();
            syncToolbar();
            // The foobar2000 host may also need to see this registered message.
            return false;
        }
        if (msg == WM_COMMAND && HIWORD(wp) == THBN_CLICKED) {
            const auto id = LOWORD(wp);
            if (id < previousId || id > nextId) return false;
            if (id == previousId) command(TaskbarCommand::Previous);
            else if (id == playPauseId) command(TaskbarCommand::PlayPause);
            else command(TaskbarCommand::Next);
            result = 0;
            return true;
        }
        return false;
    }

private:
    static constexpr wchar_t coverWindowClass[] = L"PolaPlayerTaskbarCoverTab";
    static constexpr WORD previousId = 0x4b70, playPauseId = 0x4b71, nextId = 0x4b72;
    HWND window_ = nullptr;
    HWND coverTab_ = nullptr;
    HINSTANCE instance_ = nullptr;
    UINT taskbarCreated_ = 0, iconSize_ = 0;
    bool buttonReady_ = false, buttonsAdded_ = false, toolbarDirty_ = true;
    bool showPause_ = false, chinese_ = false;
    bool ownsCoverClass_ = false, coverTabRegistered_ = false, coverTabUnavailable_ = false;
    ULONGLONG retryAt_ = 0;
    taskbar_preview::ComPtr<ITaskbarList4> taskbar_;
    std::array<taskbar_preview::Icon, 4> icons_;
    taskbar_cover::Dib cover_;

    static LRESULT CALLBACK coverWindowProc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) {
        if (msg == WM_NCCREATE) {
            auto* create = reinterpret_cast<CREATESTRUCTW*>(lp);
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(create->lpCreateParams));
        }
        const auto self = reinterpret_cast<TaskbarPreview*>(GetWindowLongPtrW(hwnd, GWLP_USERDATA));
        if (!self) return DefWindowProcW(hwnd, msg, wp, lp);
        switch (msg) {
        case WM_DWMSENDICONICTHUMBNAIL:
            if (auto bitmap = taskbar_cover::thumbnail(self->cover_, HIWORD(lp), LOWORD(lp))) {
                if (SUCCEEDED(DwmSetIconicThumbnail(hwnd, bitmap.get(), 0))) return 0;
            }
            break;
        case WM_COMMAND:
            if (HIWORD(wp) == THBN_CLICKED && LOWORD(wp) >= previousId && LOWORD(wp) <= nextId) {
                PostMessageW(self->window_, msg, wp, 0);
                return 0;
            }
            break;
        case WM_ACTIVATE:
            if (LOWORD(wp) != WA_INACTIVE) {
                if (IsIconic(self->window_)) ShowWindow(self->window_, SW_RESTORE);
                SetForegroundWindow(self->window_);
                return 0;
            }
            break;
        case WM_CLOSE:
            PostMessageW(self->window_, WM_CLOSE, 0, 0);
            return 0;
        }
        return DefWindowProcW(hwnd, msg, wp, lp);
    }

    void updateCoverTabTitle() const {
        wchar_t title[256]{};
        GetWindowTextW(window_, title, static_cast<int>(std::size(title)));
        SetWindowTextW(coverTab_, title);
    }

    HRESULT setCoverTabProperties() const {
        // The proxy supplies only the thumbnail. Windows renders Peek from the real window.
        const auto flags = cover_ ? STPF_USEAPPPEEKALWAYS
            : static_cast<STPFLAG>(STPF_USEAPPPEEKALWAYS | STPF_USEAPPTHUMBNAILALWAYS);
        return taskbar_->SetTabProperties(coverTab_, flags);
    }

    bool createCoverTab() {
        if (!ownsCoverClass_) {
            WNDCLASSW windowClass{};
            windowClass.lpfnWndProc = coverWindowProc;
            windowClass.hInstance = instance_;
            windowClass.lpszClassName = coverWindowClass;
            ownsCoverClass_ = RegisterClassW(&windowClass) != 0;
            if (!ownsCoverClass_) return false;
        }
        coverTab_ = CreateWindowExW(WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE, coverWindowClass, L"",
            WS_POPUP | WS_BORDER | WS_CAPTION | WS_SYSMENU, 0, 0, 10, 10,
            nullptr, nullptr, instance_, this);
        if (!coverTab_) return false;
        updateCoverTabTitle();
        const BOOL iconic = TRUE;
        if (FAILED(DwmSetWindowAttribute(coverTab_, DWMWA_FORCE_ICONIC_REPRESENTATION, &iconic, sizeof(iconic))) ||
            FAILED(DwmSetWindowAttribute(coverTab_, DWMWA_HAS_ICONIC_BITMAP, &iconic, sizeof(iconic))) ||
            FAILED(taskbar_->RegisterTab(coverTab_, window_))) return false;
        coverTabRegistered_ = true;
        return SUCCEEDED(setCoverTabProperties()) &&
            SUCCEEDED(taskbar_->SetTabOrder(coverTab_, nullptr)) &&
            SUCCEEDED(taskbar_->SetTabActive(coverTab_, window_, 0));
    }

    void destroyCoverTab() {
        const auto tab = std::exchange(coverTab_, nullptr);
        if (!tab) return;
        if (coverTabRegistered_ && taskbar_) taskbar_->UnregisterTab(tab);
        coverTabRegistered_ = false;
        DestroyWindow(tab);
    }

    void abandonCoverTab() {
        destroyCoverTab();
        coverTabUnavailable_ = true;
        toolbarDirty_ = true;
        retryAt_ = 0;
    }

    bool prepareIcons(UINT size) {
        if (size == iconSize_) return true;
        using taskbar_preview::Glyph;
        constexpr std::array glyphs{ Glyph::Previous, Glyph::Play, Glyph::Pause, Glyph::Next };
        std::array<taskbar_preview::Icon, glyphs.size()> next;
        for (std::size_t i = 0; i < glyphs.size(); ++i) {
            next[i] = taskbar_preview::drawGlyph(glyphs[i], size);
            if (!next[i]) return false;
        }
        icons_ = std::move(next);
        iconSize_ = size;
        return true;
    }

    bool updateToolbar(UINT size) {
        if (!taskbar_) {
            if (FAILED(CoCreateInstance(CLSID_TaskbarList, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&taskbar_))))
                return false;
            if (FAILED(taskbar_->HrInit())) {
                taskbar_.Reset();
                return false;
            }
        }
        if (!prepareIcons(size)) return false;
        const std::array<const wchar_t*, 3> labels{
            chinese_ ? L"\u4e0a\u4e00\u9996" : L"Previous track",
            showPause_ ? (chinese_ ? L"\u6682\u505c" : L"Pause") : (chinese_ ? L"\u64ad\u653e" : L"Play"),
            chinese_ ? L"\u4e0b\u4e00\u9996" : L"Next track"
        };
        const std::array<WORD, 3> ids{ previousId, playPauseId, nextId };
        const std::array<std::size_t, 3> iconIndices{ 0, showPause_ ? 2u : 1u, 3 };
        std::array<THUMBBUTTON, 3> buttons{};
        for (std::size_t i = 0; i < buttons.size(); ++i) {
            auto& button = buttons[i];
            button.dwMask = static_cast<THUMBBUTTONMASK>(THB_ICON | THB_TOOLTIP | THB_FLAGS);
            button.iId = ids[i];
            button.hIcon = icons_[iconIndices[i]].get();
            button.dwFlags = THBF_ENABLED;
            lstrcpynW(button.szTip, labels[i], static_cast<int>(std::size(button.szTip)));
        }
        const UINT count = static_cast<UINT>(buttons.size());
        if (coverTab_) {
            if (SUCCEEDED(taskbar_->ThumbBarUpdateButtons(coverTab_, count, buttons.data()))) return true;
            abandonCoverTab();
        }
        const auto result = buttonsAdded_ ? taskbar_->ThumbBarUpdateButtons(window_, count, buttons.data())
            : taskbar_->ThumbBarAddButtons(window_, count, buttons.data());
        if (FAILED(result)) return false;
        if (cover_ && !coverTabUnavailable_) {
            if (!createCoverTab() || FAILED(taskbar_->ThumbBarAddButtons(coverTab_, count, buttons.data())))
                abandonCoverTab();
        }
        return true;
    }

    void syncToolbar() {
        if (!window_ || !buttonReady_) return;
        const UINT dpi = GetDpiForWindow(window_);
        const UINT size = static_cast<UINT>(std::clamp(GetSystemMetricsForDpi(SM_CXICON, dpi ? dpi : 96),
            32, static_cast<int>(taskbar_preview::maxIconSize)));
        if (!toolbarDirty_ && size == iconSize_) return;
        const auto now = GetTickCount64();
        if (now < retryAt_) return;
        if (updateToolbar(size)) {
            toolbarDirty_ = false;
            buttonsAdded_ = true;
            retryAt_ = 0;
        } else {
            toolbarDirty_ = true;
            retryAt_ = now + 1000;
        }
    }
};

} // namespace pola
