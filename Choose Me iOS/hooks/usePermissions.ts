import { useState, useCallback, useEffect } from 'react';
import { permissionService, PermissionType, PermissionRequest } from '../services/permissionService';

export const usePermissions = () => {
  const [currentPermission, setCurrentPermission] = useState<PermissionRequest | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);

  useEffect(() => {
    const handlePermissionRequest = (event: Event) => {
      const customEvent = event as CustomEvent;
      const detail = customEvent.detail as PermissionRequest;
      setCurrentPermission(detail);
      setIsModalOpen(true);
    };

    const refresh=()=>{if(document.visibilityState!=='hidden')void permissionService.refreshPermissions();};
    const dismiss=()=>{setIsModalOpen(false);setCurrentPermission(null);};
    window.addEventListener('permissionDismiss',dismiss);
    window.addEventListener('permissionRequest', handlePermissionRequest);
    window.addEventListener('focus',refresh);
    document.addEventListener('visibilitychange',refresh);
    refresh(); // status inspection only; no requests
    return () => {window.removeEventListener('permissionRequest',handlePermissionRequest);window.removeEventListener('permissionDismiss',dismiss);window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',refresh);};
  }, []);

  const handleAllow = useCallback(async () => {
    if (currentPermission) {
      // Close this request before awaiting the native prompt. Otherwise a
      // subsequent microphone prompt may be erased by the camera callback.
      setIsModalOpen(false);
      setCurrentPermission(null);
      try {
        await currentPermission.onAllow();
      } catch (e) {
        console.error('Permission error:', e);
      }
    }
  }, [currentPermission]);

  const handleDeny = useCallback(() => {
    if (currentPermission) {
      setIsModalOpen(false);
      setCurrentPermission(null);
      currentPermission.onDeny();
    }
  }, [currentPermission]);

  const requestCamera = useCallback(() => permissionService.requestCamera(), []);
  const requestMicrophone = useCallback(() => permissionService.requestMicrophone(), []);
  const requestNotifications = useCallback(() => permissionService.requestNotifications(), []);
  const requestLocation = useCallback(() => permissionService.requestLocation(), []);
  const requestStorage = useCallback(() => permissionService.requestStorage(), []);

  return {
    isModalOpen,
    currentPermission,
    dismissPermissionRequest: useCallback(() => permissionService.dismissBlocked(), []),
    handleAllow,
    handleDeny,
    requestCamera,
    requestMicrophone,
    requestNotifications,
    requestLocation,
    requestStorage,
    getPermissionState: (type: PermissionType) => permissionService.getPermissionState(type),
    getAllPermissions: () => permissionService.getAllPermissions()
  };
};
