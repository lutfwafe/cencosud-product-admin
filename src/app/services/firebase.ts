import { Injectable, inject } from '@angular/core';

// ===== Firebase =====
import { AngularFireAuth } from '@angular/fire/compat/auth';
import { getAuth, signInWithEmailAndPassword, createUserWithEmailAndPassword, updateProfile, sendPasswordResetEmail } from 'firebase/auth';
import { User } from '../models/user.model';
import { AngularFirestore } from '@angular/fire/compat/firestore';
import { getFirestore, setDoc, doc, getDoc, addDoc, collection, updateDoc, deleteDoc, getDocs } from '@angular/fire/firestore';
import { Utils } from './utils';

@Injectable({
  providedIn: 'root',
})
export class FirebaseService {

  auth = inject(AngularFireAuth);
  firestore = inject(AngularFirestore);
  utilsSvc = inject(Utils);



  //===== Autenticacion =====

  getAuth() {
    return getAuth();
  }

  //== Acceder ==
  signIn(user: User) {
    return signInWithEmailAndPassword(getAuth(), user.email, user.password);
  }

  //== Crear usuario ==
  signUp(user: User) {
    return createUserWithEmailAndPassword(getAuth(), user.email, user.password);
  }

  //== Actualizar usuario ==
  updateUser(displayName: string) {
    return updateProfile(getAuth().currentUser, { displayName })
  }
  //==== Enviar mail para restablecer contraseña ====
  sendRecoveryEmail(email: string) {
    return sendPasswordResetEmail(getAuth(), email);
  }

  //==== Cerrar sesion ====
  signOut() {
    getAuth().signOut();
    localStorage.removeItem('user');
    this.utilsSvc.routerLink('/auth');
  }



  // =========== Base de datos ===========

  // ===== Obtener colección =====
  getCollection(path: string) {
    return getDocs(collection(getFirestore(), path));
  }

  // ===== Setear un documento ====
  setDocument(path: string, data: any) {
    return setDoc(doc(getFirestore(), path), data);
  }

  // ===== Actualizar un documento ====
  updateDocument(path: string, data: any) {
    return updateDoc(doc(getFirestore(), path), data);
  }

  // ===== Eliminar un documento ====
  deleteDocument(path: string) {
    return deleteDoc(doc(getFirestore(), path));
  }

  // ===== Agregar un documento ====
  addDocument(path: string, data: any) {
    return addDoc(collection(getFirestore(), path), data);
  }

  //===== Obtener documento =====
  async getDocument(path: string) {
    return (await getDoc(doc(getFirestore(), path))).data();
  }
}
